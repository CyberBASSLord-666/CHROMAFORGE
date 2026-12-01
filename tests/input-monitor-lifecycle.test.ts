import test from 'node:test';
import assert from 'node:assert/strict';
import { InputMonitor, type InputMonitorSettings } from '../src/timeline/inputMonitor';
import { ChannelDevices } from '../src/audio/channelDevices';
import { neutralChannel } from '../src/studio/channelSettings';

class ParamFixture {
  value = 0;
  failHold = false;
  setValueAtTime(value: number) { this.value = value; return this; }
  linearRampToValueAtTime(value: number) { this.value = value; return this; }
  setTargetAtTime(value: number) { this.value = value; return this; }
  cancelScheduledValues() { return this; }
  cancelAndHoldAtTime() { if (this.failHold) throw Error('Audio context was closed'); return this; }
}
class NodeFixture {
  readonly gain = new ParamFixture();
  readonly frequency = new ParamFixture();
  readonly Q = new ParamFixture();
  readonly knee = new ParamFixture();
  readonly threshold = new ParamFixture();
  readonly ratio = new ParamFixture();
  readonly attack = new ParamFixture();
  readonly release = new ParamFixture();
  readonly edges: { destination: NodeFixture; output: number; input: number }[] = [];
  readonly disconnects: (NodeFixture | undefined)[] = [];
  failConnect = false;
  constructor(readonly kind: string) {}
  connect(destination: NodeFixture, output = 0, input = 0) {
    this.edges.push({ destination, output, input });
    if (this.failConnect) throw Error('Source connection failed');
    return destination;
  }
  disconnect(destination?: NodeFixture) {
    this.disconnects.push(destination);
    for (let i = this.edges.length - 1; i >= 0; i--)
      if (!destination || this.edges[i].destination === destination) this.edges.splice(i, 1);
  }
}
class ContextFixture {
  currentTime = 0;
  sampleRate = 48000;
  state = 'running';
  destination = new NodeFixture('destination');
  readonly nodes: NodeFixture[] = [];
  failGain = false;
  private make(kind: string) { const node = new NodeFixture(kind); this.nodes.push(node); return node; }
  createChannelSplitter() { return this.make('splitter'); }
  createChannelMerger() { return this.make('merger'); }
  createGain() { if (this.failGain) throw Error('Gain allocation failed'); return this.make('gain'); }
  createBiquadFilter() { return this.make('filter'); }
  createDynamicsCompressor() { return this.make('compressor'); }
}
function fixture(devices = false) {
  const context = new ContextFixture(), source = new NodeFixture('input');
  const recorder = new NodeFixture('dry recorder'), meter = new NodeFixture('dry meter');
  source.connect(recorder, 0, 0); source.connect(meter, 0, 0);
  const settings: InputMonitorSettings = { channels: [2, 3], gain: .2,
    tempo: [{ beat: 0, bpm: 120 }], beat: 0, ...(devices ? { devices: { ...neutralChannel } } : {}) };
  return { context, source, recorder, meter, settings,
    create: () => new InputMonitor(context as never, source as never, 4, settings),
    unchangedDry: () => {
      assert.deepEqual(source.edges.map(edge => edge.destination), [recorder, meter]);
      assert.ok(source.disconnects.every(destination => destination?.kind === 'splitter'),
        'monitor cleanup must never disconnect all input outputs or touch a recorder route');
    },
  };
}

test('an allocation failure releases already-created monitor nodes without touching dry capture routes', () => {
  const f = fixture(); f.context.failGain = true;
  assert.throws(f.create, /Gain allocation failed/);
  assert.equal(f.context.nodes.length, 2);
  assert.ok(f.context.nodes.every(node => node.disconnects.length === 1 && node.edges.length === 0));
  f.unchangedDry();
});

test('device configuration and initial scheduling failures roll back the complete monitor before input connection', t => {
  for (const method of ['set', 'scheduleEffects'] as const) {
    const f = fixture(true);
    const stub = t.mock.method(ChannelDevices.prototype, method, () => { throw Error('Device budget or schedule failed'); });
    assert.throws(f.create, /Device budget or schedule failed/);
    stub.mock.restore();
    assert.ok(f.context.nodes.length > 3, 'the real ChannelDevices constructor was exercised');
    assert.ok(f.context.nodes.every(node => node.edges.length === 0));
    assert.equal(f.source.edges.length, 2);
    f.unchangedDry();
  }
});

test('a source connection that throws after attachment is rolled back while preexisting dry routes survive', () => {
  const f = fixture(true); f.source.failConnect = true;
  assert.throws(f.create, /Source connection failed/);
  f.unchangedDry();
  assert.ok(f.context.nodes.every(node => node.edges.length === 0));
});

test('failed cleanup callbacks do not suppress later monitor-node disconnections or the original setup error', t => {
  const f = fixture(true), dispose = ChannelDevices.prototype.dispose;
  t.mock.method(ChannelDevices.prototype, 'set', () => { throw Error('Original monitor setup failure'); });
  t.mock.method(ChannelDevices.prototype, 'dispose', function(this: ChannelDevices) {
    dispose.call(this); throw Error('Device cleanup failure');
  });
  assert.throws(f.create, /Original monitor setup failure/);
  f.unchangedDry();
  assert.ok(f.context.nodes.every(node => node.edges.length === 0));
});

test('a closed-context gain error cannot prevent disposal; ordinary disposal remains idempotent', t => {
  const closed = fixture(true), monitor = closed.create();
  assert.equal(closed.source.edges.length, 3);
  closed.context.nodes[2].gain.failHold = true;
  assert.doesNotThrow(() => monitor.dispose());
  monitor.dispose(); closed.unchangedDry();
  assert.ok(closed.context.nodes.every(node => node.edges.length === 0));

  const normal = fixture(true), second = normal.create();
  const delayed: (() => void)[] = [];
  t.mock.method(globalThis, 'setTimeout', (callback: () => void) => { delayed.push(callback); return 1 as never; });
  second.dispose(); second.dispose(); normal.unchangedDry();
  assert.equal(delayed.length, 1);
  delayed[0](); delayed[0]();
  assert.ok(normal.context.nodes.every(node => node.edges.length === 0));
});
