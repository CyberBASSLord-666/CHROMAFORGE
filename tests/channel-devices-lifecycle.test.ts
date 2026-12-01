import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelDevices } from '../src/audio/channelDevices';
import { ParametricEq } from '../src/audio/parametricEq';
import { TrackEffects } from '../src/audio/trackEffects';
import { neutralChannel } from '../src/studio/channelSettings';
import { initialBand, type EqBand } from '../src/studio/parametricEq';

type Operation = 'allocate' | 'connect' | 'configure' | 'parameter';
class ParamFixture {
  private stored: number;
  readonly calls: { method: string; value?: number; time: number; constant?: number }[] = [];
  constructor(private ctx: ContextFixture, value = 0) { this.stored = value; }
  get value() { return this.stored; }
  set value(value: number) { this.ctx.operation('configure'); this.stored = value; }
  setValueAtTime(value: number, time: number) {
    this.ctx.operation('parameter'); this.stored = value;
    this.calls.push({ method: 'set', value, time }); return this;
  }
  setTargetAtTime(value: number, time: number, constant: number) {
    this.ctx.operation('parameter'); this.stored = value;
    this.calls.push({ method: 'target', value, time, constant }); return this;
  }
  linearRampToValueAtTime(value: number, time: number) {
    this.ctx.operation('parameter'); this.stored = value;
    this.calls.push({ method: 'ramp', value, time }); return this;
  }
  cancelAndHoldAtTime(time: number) {
    this.ctx.operation('parameter'); this.calls.push({ method: 'hold', time }); return this;
  }
}
class NodeFixture {
  readonly gain: ParamFixture;
  readonly frequency: ParamFixture;
  readonly Q: ParamFixture;
  readonly knee: ParamFixture;
  readonly threshold: ParamFixture;
  readonly ratio: ParamFixture;
  readonly attack: ParamFixture;
  readonly release: ParamFixture;
  readonly edges: { destination: NodeFixture; output: number; input: number }[] = [];
  readonly disconnects: (NodeFixture | undefined)[] = [];
  disconnectFailure?: 'before' | 'after';
  private filterType = 'lowpass';
  constructor(private ctx: ContextFixture, readonly kind: string) {
    this.gain = new ParamFixture(ctx, kind === 'gain' ? 1 : 0);
    this.frequency = new ParamFixture(ctx); this.Q = new ParamFixture(ctx);
    this.knee = new ParamFixture(ctx); this.threshold = new ParamFixture(ctx);
    this.ratio = new ParamFixture(ctx); this.attack = new ParamFixture(ctx); this.release = new ParamFixture(ctx);
  }
  get type() { return this.filterType; }
  set type(value: string) { this.ctx.operation('configure'); this.filterType = value; }
  connect(destination: NodeFixture, output = 0, input = 0) {
    this.edges.push({ destination, output, input });
    // Exercise rollback even if a native call attached its edge before failing.
    this.ctx.operation('connect'); return destination;
  }
  disconnect(destination?: NodeFixture) {
    this.disconnects.push(destination);
    if (this.disconnectFailure === 'before') throw Error('Disconnect failed');
    for (let i = this.edges.length - 1; i >= 0; i--)
      if (!destination || this.edges[i].destination === destination) this.edges.splice(i, 1);
    if (this.disconnectFailure === 'after') throw Error('Disconnect failed after teardown');
  }
}
class ContextFixture {
  currentTime = 0.5;
  sampleRate = 48000;
  state = 'running';
  readonly nodes: NodeFixture[] = [];
  readonly counts: Record<Operation, number> = { allocate: 0, connect: 0, configure: 0, parameter: 0 };
  failure = Error('Injected native graph failure');
  fault?: { operation: Operation; at: number };
  operation(operation: Operation) {
    const count = ++this.counts[operation];
    if (this.fault?.operation === operation && this.fault.at === count) throw this.failure;
  }
  private make(kind: string) {
    this.operation('allocate'); const node = new NodeFixture(this, kind); this.nodes.push(node); return node;
  }
  external(kind: string) { return new NodeFixture(this, kind); }
  createBiquadFilter() { return this.make('filter'); }
  createGain() { return this.make('gain'); }
  createChannelSplitter() { return this.make('splitter'); }
  createChannelMerger() { return this.make('merger'); }
  createDynamicsCompressor() { return this.make('compressor'); }
}
const bands: EqBand[] = [
  { ...initialBand, frequency: 700, gain: 4 },
  { ...initialBand, type: 'highpass', frequency: 90, q: Math.SQRT1_2 },
];
function graphFixture() {
  const ctx = new ContextFixture(), destination = ctx.external('destination');
  const outside = ctx.external('other source'), output = ctx.external('speaker');
  outside.connect(destination); destination.connect(output);
  const baseline = { ...ctx.counts };
  const externalUnchanged = () => {
    assert.deepEqual(outside.edges.map(edge => edge.destination), [destination]);
    assert.deepEqual(destination.edges.map(edge => edge.destination), [output]);
    assert.equal(outside.disconnects.length, 0); assert.equal(destination.disconnects.length, 0);
  };
  return { ctx, destination, baseline, externalUnchanged,
    create: () => new ChannelDevices(ctx as never, destination as never) };
}
function released(nodes: readonly NodeFixture[]) {
  for (const node of nodes) {
    assert.equal(node.edges.length, 0, `${node.kind} retained a connection`);
    assert.ok(node.disconnects.length > 0, `${node.kind} was never released`);
  }
}
function connections(nodes: readonly NodeFixture[]) {
  return nodes.map(node => node.edges.map(edge => ({ ...edge })));
}
function captureTimers(t: { mock: { method: (...args: any[]) => any } }) {
  let serial = 0;
  const timers = new Map<number, { callback: () => void; ms: number }>();
  t.mock.method(globalThis, 'setTimeout', (callback: () => void, ms: number) => {
    timers.set(++serial, { callback, ms }); return serial as never;
  });
  t.mock.method(globalThis, 'clearTimeout', (id?: number) => { if (id !== undefined) timers.delete(id); });
  return timers;
}

test('every channel constructor allocation, connection, and property failure releases partial native nodes', () => {
  const reference = graphFixture(), channel = reference.create();
  const counts = { ...reference.ctx.counts }; channel.dispose();
  for (const operation of ['allocate', 'connect', 'configure'] as const) {
    for (let at = reference.baseline[operation] + 1; at <= counts[operation]; at++) {
      const f = graphFixture(); f.ctx.fault = { operation, at };
      assert.throws(f.create, error => error === f.ctx.failure, `${operation} ${at}`);
      released(f.ctx.nodes); f.externalUnchanged();
    }
  }
});

test('failed insert initialization disposes the constructed TrackEffects and preserves the setup error', t => {
  const f = graphFixture(), set = TrackEffects.prototype.set, dispose = TrackEffects.prototype.dispose;
  let disposed = 0;
  t.mock.method(TrackEffects.prototype, 'set', function(this: TrackEffects, ...args: Parameters<typeof set>) {
    set.apply(this, args); throw f.ctx.failure;
  });
  t.mock.method(TrackEffects.prototype, 'dispose', function(this: TrackEffects) {
    disposed++; dispose.call(this); throw Error('Child cleanup failed after releasing its graph');
  });
  assert.throws(f.create, error => error === f.ctx.failure);
  assert.equal(disposed, 1); released(f.ctx.nodes); f.externalUnchanged();
});

test('a failed constructor continues releasing owned nodes after a disconnect throws', () => {
  const f = graphFixture(), create = f.ctx.createBiquadFilter.bind(f.ctx);
  f.ctx.createBiquadFilter = () => {
    const node = create(); node.disconnectFailure = 'after'; return node;
  };
  f.ctx.fault = { operation: 'allocate', at: 9 };
  assert.throws(f.create, error => error === f.ctx.failure);
  released(f.ctx.nodes); f.externalUnchanged();
});

test('channel disposal is idempotent, best-effort, and cannot reconnect a disposed strip', t => {
  const f = graphFixture(), channel = f.create();
  channel.set({ ...neutralChannel, parametric: bands }, true);
  const parametricDispose = ParametricEq.prototype.dispose, effectsDispose = TrackEffects.prototype.dispose;
  let equalizers = 0, inserts = 0;
  t.mock.method(ParametricEq.prototype, 'dispose', function(this: ParametricEq) {
    equalizers++; parametricDispose.call(this); throw Error('EQ cleanup callback failed');
  });
  t.mock.method(TrackEffects.prototype, 'dispose', function(this: TrackEffects) {
    inserts++; effectsDispose.call(this); throw Error('Insert cleanup callback failed');
  });
  const broken = f.ctx.nodes[2]; broken.disconnectFailure = 'before';
  assert.doesNotThrow(() => channel.dispose());
  const attempts = f.ctx.nodes.map(node => node.disconnects.length), count = f.ctx.nodes.length;
  channel.dispose(); channel.set({ ...neutralChannel, parametric: bands }, true); channel.setTempo(120, 0);
  assert.equal(equalizers, 1); assert.equal(inserts, 1); assert.equal(channel.latencyFrames, 0);
  assert.deepEqual(f.ctx.nodes.map(node => node.disconnects.length), attempts);
  assert.equal(f.ctx.nodes.length, count);
  released(f.ctx.nodes.filter(node => node !== broken));
  assert.ok(broken.disconnects.length > 0); f.externalUnchanged();
});

function equalizerFixture() {
  const ctx = new ContextFixture(), input = ctx.external('source'), output = ctx.external('output');
  const dry = ctx.external('dry recording'), speaker = ctx.external('speaker');
  input.connect(dry); output.connect(speaker);
  const eq = new ParametricEq(ctx as never, input as never, output as never);
  return { ctx, input, output, dry, eq,
    externalUnchanged: () => {
      assert.ok(input.edges.some(edge => edge.destination === dry));
      assert.ok(input.disconnects.every(destination => destination !== undefined && destination !== dry));
      assert.deepEqual(output.edges.map(edge => edge.destination), [speaker]);
      assert.equal(output.disconnects.length, 0);
    } };
}

test('EQ allocation, connection, and preparation failures release new paths and permit the same settings to retry', () => {
  const reference = equalizerFixture(), baseline = { ...reference.ctx.counts };
  reference.eq.set(bands, true);
  const counts = { ...reference.ctx.counts }; reference.eq.dispose();
  for (const operation of ['allocate', 'connect', 'configure', 'parameter'] as const) {
    for (let at = baseline[operation] + 1; at <= counts[operation]; at++) {
      const f = equalizerFixture(); f.ctx.fault = { operation, at };
      assert.throws(() => f.eq.set(bands, true), error => error === f.ctx.failure, `${operation} ${at}`);
      released(f.ctx.nodes); assert.deepEqual(f.input.edges.map(edge => edge.destination), [f.dry]);
      f.externalUnchanged();
      f.ctx.fault = undefined; f.eq.set(bands, true);
      assert.equal(f.input.edges.length, 2, 'the same settings object must retry after failed preparation');
      f.eq.dispose(); released(f.ctx.nodes); f.externalUnchanged();
    }
  }
});

test('failed EQ layout replacement retains the old path and its settings cache', () => {
  const f = equalizerFixture(), original = [bands[0]];
  f.eq.set(original, true);
  const previousNodes = [...f.ctx.nodes], previousConnections = connections(previousNodes), previousInput = [...f.input.edges];
  f.ctx.fault = { operation: 'parameter', at: f.ctx.counts.parameter + 1 };
  assert.throws(() => f.eq.set(bands, true), error => error === f.ctx.failure);
  assert.deepEqual(connections(previousNodes), previousConnections); assert.deepEqual(f.input.edges, previousInput);
  released(f.ctx.nodes.slice(previousNodes.length)); f.externalUnchanged();
  f.ctx.fault = undefined; f.eq.set(bands, true);
  released(previousNodes); assert.equal(f.input.edges.length, 2);
  f.eq.dispose(); released(f.ctx.nodes); f.externalUnchanged();
});

test('first channel EQ insertion keeps the working direct route through every preparation allocation or connection failure', t => {
  captureTimers(t);
  const reference = graphFixture(), channel = reference.create(), baseline = { ...reference.ctx.counts };
  channel.set({ ...neutralChannel, parametric: bands });
  const counts = { ...reference.ctx.counts }; channel.dispose();
  for (const operation of ['allocate', 'connect'] as const) {
    for (let at = baseline[operation] + 1; at <= counts[operation]; at++) {
      const f = graphFixture(), current = f.create(), originalNodes = [...f.ctx.nodes];
      const originalConnections = connections(originalNodes);
      f.ctx.fault = { operation, at };
      assert.throws(() => current.set({ ...neutralChannel, parametric: bands }), error => error === f.ctx.failure);
      assert.deepEqual(connections(originalNodes), originalConnections);
      released(f.ctx.nodes.slice(originalNodes.length)); f.externalUnchanged();
      f.ctx.fault = undefined; current.set({ ...neutralChannel, parametric: bands });
      assert.ok(!f.ctx.nodes[2].edges.some(edge => edge.destination === f.ctx.nodes[3]));
      current.dispose(); released(f.ctx.nodes); f.externalUnchanged();
    }
  }
});

test('first channel EQ insertion connects no candidate output before detaching the direct route', t => {
  const timers = captureTimers(t);
  for (const immediate of [false, true]) {
    const f = graphFixture(), channel = f.create(), high = f.ctx.nodes[2], stereo = f.ctx.nodes[3];
    const levels: NodeFixture[] = [], outputConnections: NodeFixture[] = [];
    const create = f.ctx.createGain.bind(f.ctx), disconnect = high.disconnect.bind(high);
    let detached = false;
    f.ctx.createGain = () => {
      const node = create(), connect = node.connect.bind(node); levels.push(node);
      node.connect = (destination, ...ports) => {
        if (destination === stereo) {
          assert.equal(detached, true, 'the direct route must be detached before an EQ output connects');
          assert.ok(!high.edges.some(edge => edge.destination === stereo));
          outputConnections.push(node);
        }
        return connect(destination, ...ports);
      };
      return node;
    };
    high.disconnect = destination => {
      if (destination === stereo) {
        assert.ok(levels.length > 0, 'complete the candidate preparation before switching');
        assert.ok(levels.every(level => level.edges.length === 0));
        assert.ok(levels.every(level => level.gain.calls.length === 0), 'defer level ramps until activation');
        assert.equal(timers.size, 0, 'a prepared flat path must not retire before activation');
        disconnect(destination); detached = true;
      } else disconnect(destination);
    };
    channel.set({ ...neutralChannel, parametric: bands }, immediate);
    assert.equal(outputConnections.length, immediate ? 1 : 2);
    channel.dispose(); released(f.ctx.nodes); f.externalUnchanged();
    assert.equal(timers.size, 0);
  }
});

test('failed first EQ activation restores the direct route after parameter or partial output-connection failure', t => {
  captureTimers(t);
  const activate = ParametricEq.prototype.activate;
  for (const [operation, count] of [['parameter', 4], ['connect', 2]] as const) {
    for (let offset = 1; offset <= count; offset++) {
      const f = graphFixture(), channel = f.create(), originalNodes = [...f.ctx.nodes];
      const originalConnections = connections(originalNodes), high = f.ctx.nodes[2], stereo = f.ctx.nodes[3];
      const stub = t.mock.method(ParametricEq.prototype, 'activate', function(this: ParametricEq) {
        assert.ok(!high.edges.some(edge => edge.destination === stereo));
        f.ctx.fault = { operation, at: f.ctx.counts[operation] + offset };
        return activate.call(this);
      });
      assert.throws(() => channel.set({ ...neutralChannel, parametric: bands }), error => error === f.ctx.failure);
      stub.mock.restore();
      assert.deepEqual(connections(originalNodes), originalConnections);
      released(f.ctx.nodes.slice(originalNodes.length)); f.externalUnchanged();
      f.ctx.fault = undefined;
      channel.set({ ...neutralChannel, parametric: bands });
      assert.ok(!high.edges.some(edge => edge.destination === stereo));
      channel.dispose(); released(f.ctx.nodes); f.externalUnchanged();
    }
  }
});

test('first EQ insertion starts its full 12 ms audible fade at the fresh activation time', t => {
  const timers = captureTimers(t), f = graphFixture(), channel = f.create();
  const high = f.ctx.nodes[2], stereo = f.ctx.nodes[3], disconnect = high.disconnect.bind(high);
  const levels: NodeFixture[] = [], create = f.ctx.createGain.bind(f.ctx);
  f.ctx.createGain = () => { const node = create(); levels.push(node); return node; };
  high.disconnect = destination => {
    if (destination === stereo) {
      assert.equal(f.ctx.currentTime, .5);
      assert.equal(timers.size, 0);
      assert.ok(levels.every(level => level.edges.length === 0 && level.gain.calls.length === 0));
      // Preparation is not assumed to finish within one audio quantum.
      f.ctx.currentTime = 3.25;
    }
    disconnect(destination);
  };
  channel.set({ ...neutralChannel, parametric: bands });
  assert.equal(levels.length, 2);
  const [flat, filtered] = levels;
  assert.deepEqual(flat.gain.calls, [
    { method: 'set', value: 1, time: 3.25 },
    { method: 'ramp', value: 0, time: 3.262 },
  ]);
  assert.deepEqual(filtered.gain.calls, [
    { method: 'set', value: 0, time: 3.25 },
    { method: 'ramp', value: 1, time: 3.262 },
  ]);
  assert.ok(levels.every(level => level.edges.some(edge => edge.destination === stereo)));
  assert.equal(timers.size, 1);
  const pending = [...timers.values()][0]; assert.equal(pending.ms, 22); pending.callback();
  released([flat]); assert.equal(filtered.edges.length, 1);
  channel.dispose(); released(f.ctx.nodes); f.externalUnchanged();
});

test('EQ keeps filters for parameter edits, initializes new paths muted, and retains its live 12 ms crossfade', t => {
  const timers = captureTimers(t), f = equalizerFixture(), connectedLevels: number[] = [];
  const create = f.ctx.createGain.bind(f.ctx);
  f.ctx.createGain = () => {
    const node = create(), connect = node.connect.bind(node);
    node.connect = (destination, ...ports) => {
      if (destination === f.output) connectedLevels.push(node.gain.value);
      return connect(destination, ...ports);
    };
    return node;
  };
  f.eq.set([bands[0]], true);
  const originalFilter = f.ctx.nodes[0], originalLevel = f.ctx.nodes[1], count = f.ctx.nodes.length;
  f.eq.set([{ ...bands[0], gain: 6 }], false);
  assert.equal(f.ctx.nodes.length, count);
  assert.deepEqual(originalFilter.gain.calls.at(-1), { method: 'target', value: 6, time: .5, constant: .008 });
  f.eq.set(bands, false);
  assert.deepEqual(connectedLevels, [0, 0]);
  assert.deepEqual(f.ctx.nodes.at(-1)!.gain.calls.at(-1), { method: 'ramp', value: 1, time: .512 });
  assert.deepEqual(originalLevel.gain.calls.at(-1), { method: 'ramp', value: 0, time: .512 });
  assert.equal(f.input.edges.length, 3); assert.equal(timers.size, 1);
  const pending = [...timers.values()][0]; assert.equal(pending.ms, 22); pending.callback();
  released([originalFilter, originalLevel]); assert.equal(f.input.edges.length, 2);
  f.eq.dispose(); released(f.ctx.nodes); f.externalUnchanged();
});

test('failed EQ crossfade restores the old audible path and cleans the candidate', t => {
  captureTimers(t);
  const f = equalizerFixture(); f.eq.set([], true);
  const oldLevel = f.ctx.nodes[0], originalInput = [...f.input.edges], ramp = oldLevel.gain.linearRampToValueAtTime;
  oldLevel.gain.linearRampToValueAtTime = () => { throw f.ctx.failure; };
  assert.throws(() => f.eq.set(bands, false), error => error === f.ctx.failure);
  assert.deepEqual(f.input.edges, originalInput); assert.equal(oldLevel.gain.value, 1);
  released(f.ctx.nodes.slice(1)); f.externalUnchanged();
  oldLevel.gain.linearRampToValueAtTime = ramp;
  f.eq.set(bands, false); f.eq.dispose(); released(f.ctx.nodes); f.externalUnchanged();
});

test('EQ disposal releases current and retiring paths independently and never disconnects external routes', t => {
  const timers = captureTimers(t), f = equalizerFixture();
  f.eq.set([], true); f.eq.set(bands, false);
  const broken = f.ctx.nodes[1]; broken.disconnectFailure = 'before';
  assert.doesNotThrow(() => f.eq.dispose());
  assert.equal(timers.size, 0);
  const attempts = f.ctx.nodes.map(node => node.disconnects.length), count = f.ctx.nodes.length;
  f.eq.dispose(); f.eq.set(bands, true);
  assert.deepEqual(f.ctx.nodes.map(node => node.disconnects.length), attempts);
  assert.equal(f.ctx.nodes.length, count);
  assert.deepEqual(f.input.edges.map(edge => edge.destination), [f.dry]);
  released(f.ctx.nodes.filter(node => node !== broken)); f.externalUnchanged();
});
