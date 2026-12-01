import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveTrackGraph } from '../src/audio/liveTrackGraph';
import { DELAY_STORAGE_BUDGET_BYTES, delayStorageUsage, reserveDelayStorage } from '../src/audio/delayBudget';
import { checkRackLease } from '../src/native/liveTrackRack';
import { LiveBlocks } from '../src/native/live-processor.js';
import { reserveNativeMonitor } from '../src/native/session';

// Inspect connections made by the production strip graph. Its DelayNodes are the extra
// parallel-path buffers; the worklet below supplies each return's own stereo samples.
class TestContext {
  readonly sampleRate = 48000;
  createDelay() {
    return new TestNode(this);
  }
}
class TestNode {
  readonly to = new Set<TestNode>();
  readonly delayTime = { value: 0 };
  constructor(readonly context: TestContext) {}
  connect(next: TestNode) {
    this.to.add(next);
    return next;
  }
  disconnect(next?: TestNode) {
    if (!next) this.to.clear();
    else assert.ok(this.to.delete(next), 'attempted to detach an unowned audio edge');
  }
  get node() {
    return this as unknown as AudioNode;
  }
}
const frames = 256,
  lead = 3;
function graphRig() {
  const ctx = new TestContext();
  const sum = new TestNode(ctx),
    fast = new TestNode(ctx),
    slow = new TestNode(ctx);
  const graph = new LiveTrackGraph(ctx as unknown as BaseAudioContext, sum.node, frames, lead, [
    { trackId: 'keys', node: fast.node, latencyFrames: 36 },
    { trackId: 'drums', node: slow.node, latencyFrames: 41 },
  ]);
  return { ctx, sum, fast, slow, graph };
}
type Stereo = [Float32Array, Float32Array];
const stereo = (n: number): Stereo => [new Float32Array(n), new Float32Array(n)];
function nativeChannel(
  input: Stereo,
  latency: number,
  gain: number,
  mode: 'wet' | 'bypass' | 'dropped',
) {
  const carry = stereo(latency);
  const result = stereo(input[0].length);
  const ready: { sequence: number; pcm: ArrayBuffer }[] = [];
  const worklet = new LiveBlocks(
    { frames, lead, latency, instrument: false },
    (m: { type: string; sequence: number; packet: ArrayBuffer }) => {
      if (m.type !== 'block' || (mode === 'dropped' && m.sequence === 2)) return;
      const src = new Float32Array(m.packet.slice(6));
      const packet = new Float32Array(frames * 2);
      for (let ch = 0; ch < 2; ch++) {
        const data = new Float32Array(latency + frames);
        data.set(carry[ch]);
        data.set(src.subarray(ch * frames, (ch + 1) * frames), latency);
        carry[ch].set(data.subarray(frames));
        for (let f = 0; f < frames; f++) packet[ch * frames + f] = data[f] * gain;
      }
      ready.push({ sequence: m.sequence, pcm: packet.buffer });
    },
  );
  if (mode === 'bypass') worklet.receive({ type: 'bypass', value: true });
  for (let at = 0; at < input[0].length; at += 128) {
    for (const message of ready.splice(0)) worklet.receive({ type: 'audio', ...message });
    worklet.process(
      input.map((c) => c.subarray(at, at + 128)),
      result.map((c) => c.subarray(at, at + 128)),
      at,
    );
  }
  assert.equal(worklet.underruns, mode === 'dropped' ? 1 : 0);
  return result;
}
test('stereo returns with different native latencies align with the third dry track under bypass and a missed reply', () => {
  for (const mode of ['wet', 'bypass', 'dropped'] as const) {
    const { ctx, graph, sum, fast, slow } = graphRig();
    const tapA = new TestNode(ctx),
      tapB = new TestNode(ctx),
      tapC = new TestNode(ctx);
    const closeA = graph.connect(tapA.node, sum.node, 'keys'),
      closeB = graph.connect(tapB.node, sum.node, 'drums'),
      closeC = graph.connect(tapC.node, sum.node, 'bass');
    assert.deepEqual([...tapA.to], [fast]);
    assert.deepEqual([...tapB.to], [slow]);
    assert.deepEqual([...slow.to], [sum]);
    const padA = [...fast.to][0],
      padC = [...tapC.to][0];
    assert.deepEqual([...padA.to], [sum]);
    assert.deepEqual([...padC.to], [sum]);
    const range = frames * 11,
      at = frames * 2 + 3;
    const a = stereo(range),
      b = stereo(range),
      c = stereo(range);
    a[0][at] = 0.125;
    a[1][at] = -0.25;
    b[0][at] = 0.0625;
    b[1][at] = 0.03125;
    c[0][at] = 0.375;
    c[1][at] = -0.125;
    const wetA = nativeChannel(a, 36, 2, mode),
      wetB = nativeChannel(b, 41, -1, 'wet');
    const pad = [
      Math.round(padA.delayTime.value * ctx.sampleRate),
      Math.round(padC.delayTime.value * ctx.sampleRate),
    ];
    for (let ch = 0; ch < 2; ch++) {
      const mixed = new Float32Array(range);
      for (let i = 0; i < mixed.length; i++)
        mixed[i] = (wetA[ch][i - pad[0]] ?? 0) + wetB[ch][i] + (c[ch][i - pad[1]] ?? 0);
      const nonzero = [...mixed].flatMap((value, frame) => (value ? [frame] : []));
      assert.deepEqual(nonzero, [at + lead * frames + 41], mode);
      assert.equal(mixed[nonzero[0]], a[ch][at] * (mode === 'wet' ? 2 : 1) - b[ch][at] + c[ch][at]);
    }
    closeA();
    closeB();
    closeC();
    assert.equal(fast.to.size + slow.to.size + tapC.to.size, 0);
    assert.equal(delayStorageUsage(ctx as unknown as BaseAudioContext).usedBytes, 0);
  }
});
test('restarting a strip disconnects the prior native return without disturbing the other channel', () => {
  const { ctx, sum, fast, slow, graph } = graphRig();
  const before = new TestNode(ctx),
    after = new TestNode(ctx),
    other = new TestNode(ctx);
  const old = graph.connect(before.node, new TestNode(ctx).node, 'keys');
  const releaseOther = graph.connect(other.node, sum.node, 'drums');
  const fresh = graph.connect(after.node, sum.node, 'keys');
  assert.equal(before.to.size, 0);
  assert.equal(fast.to.size, 1);
  assert.deepEqual([...after.to], [fast]);
  old();
  assert.equal(fast.to.size, 1);
  assert.equal(slow.to.size, 1);
  fresh();
  assert.equal(slow.to.size, 1);
  releaseOther();
});
test('ordinary backing retains its native lead and fade while releasing the shared delay reservation after close', async () => {
  const { SynthEngine } = await import('../src/audio/index');
  const gain = () => ({ value: 1, cancelAndHoldAtTime() {}, cancelScheduledValues() {},
    linearRampToValueAtTime() {}, setValueAtTime() {} });
  class Context extends TestContext {
    currentTime = 1;
    state = 'running';
    createGain() { return Object.assign(new TestNode(this), { gain: gain() }); }
  }
  const ctx = new Context(), source = ctx.createGain(), dry = ctx.createGain(), sum = ctx.createGain(), engine = new SynthEngine();
  engine['ctx'] = ctx as unknown as AudioContext;
  engine['ordinaryInput'] = source as unknown as GainNode;
  engine['ordinaryDry'] = dry as unknown as GainNode;
  engine['masterInput'] = sum.node;
  const pressure = reserveDelayStorage(ctx as unknown as BaseAudioContext,
    (DELAY_STORAGE_BUDGET_BYTES / 8 - 256) / ctx.sampleRate);
  assert.throws(() => engine.attachStudioRackClock(809), /Audio delay memory is full/);
  assert.equal(source.to.size, 0);
  assert.equal(engine['rackDelay'], 0);
  pressure.release();
  const clock = engine.attachStudioRackClock(809);
  assert.equal(clock.alignedOutput, sum);
  const delay = [...source.to][0];
  assert.equal(delay.delayTime.value, 809 / ctx.sampleRate);
  assert.equal(engine['rackDelay'], 809 / ctx.sampleRate);
  clock.close(); clock.close();
  assert.equal(engine['rackDelay'], 0);
  assert.ok(delayStorageUsage(ctx as unknown as BaseAudioContext).usedBytes > 0, 'retiring fade retains its allocation');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(source.to.size, 0);
  assert.equal(delayStorageUsage(ctx as unknown as BaseAudioContext).usedBytes, 0);
});
test('rack timing rejects malformed, duplicated, omitted and mismatched channel identities', () => {
  const assignments = [
    { trackId: 'keys', parameters: {} },
    { trackId: 'drums', parameters: {} },
  ];
  const good = {
    id: 'rack',
    maxLatencyFrames: 41,
    channels: [
      { id: 'second', trackId: 'drums', latencyFrames: 41 },
      { id: 'first', trackId: 'keys', latencyFrames: 36 },
    ],
  };
  checkRackLease(good, assignments, 48000);
  for (const invalid of [
    { ...good, id: '' },
    { ...good, maxLatencyFrames: 36 },
    { ...good, channels: [good.channels[0], { ...good.channels[1], id: 'second' }] },
    { ...good, channels: [good.channels[0], { ...good.channels[1], trackId: 'drums' }] },
    { ...good, channels: [good.channels[0], { ...good.channels[1], trackId: 'unrequested' }] },
    { ...good, channels: [good.channels[0], { ...good.channels[1], latencyFrames: 36.1 }] },
    { ...good, channels: [null, good.channels[0]] },
  ])
    assert.throws(
      () => checkRackLease(invalid as typeof good, assignments, 48000),
      /invalid rack timing/,
    );
});
test('single- and multi-track monitors have exclusive ownership while a cancelled lease drains', async () => {
  const engine = {},
    a = reserveNativeMonitor(engine);
  assert.throws(() => reserveNativeMonitor(engine), /Stop the current/);
  let close!: () => void,
    ready = false;
  a.release(
    new Promise<void>((resolve) => {
      close = resolve;
    }),
  );
  const b = reserveNativeMonitor(engine);
  void b.previous.then(() => {
    ready = true;
  });
  await Promise.resolve();
  assert.equal(ready, false);
  a.release(Promise.resolve());
  assert.throws(() => reserveNativeMonitor(engine), /Stop the current/);
  close();
  await b.previous;
  assert.equal(ready, true);
  b.release(Promise.resolve());
});

test('the running rack follows project undo, restores one dry graph on stream failure and releases a late lease on cancellation', async (t) => {
  const { StudioPlayback } = await import('../src/studio/playback');
  const { demoStudio } = await import('../src/studio/model');
  const { claimNativeSession } = await import('../src/native/session');
  const { liveTrackRack } = await import('../src/native/liveTrackRack');
  const install = (name: string, value: unknown) => {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() =>
      old ? Object.defineProperty(globalThis, name, old) : Reflect.deleteProperty(globalThis, name),
    );
  };
  class Context extends EventTarget {
    readonly sampleRate = 48000;
    currentTime = 1;
    state = 'running';
    readonly audioWorklet = { addModule: async () => {} };
    createGain() {
      return Object.assign(new TestNode(this as unknown as TestContext), { gain: { value: 1 } });
    }
  }
  const worklets: Worklet[] = [],
    workers: Transport[] = [];
  class Worklet extends TestNode {
    messages: Record<string, unknown>[] = [];
    readonly port = {
      postMessage: (m: Record<string, unknown>) => {
        this.messages.push(m);
      },
      close: () => {},
    };
    constructor(ctx: TestContext) {
      super(ctx);
      worklets.push(this);
    }
  }
  class Transport {
    messages: { type: string; id?: string; delta?: Record<string, number> }[] = [];
    onmessage?: ({ data }: { data: { type: string; message?: string } }) => void;
    closed = false;
    constructor() {
      workers.push(this);
    }
    postMessage(m: { type: string; id?: string; delta?: Record<string, number> }) {
      this.messages.push(m);
      if (m.type === 'open') queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } }));
    }
    terminate() {
      this.closed = true;
    }
  }
  install('window', new EventTarget());
  install('location', {
    hash: '#native=' + 'a'.repeat(32),
    protocol: 'http:',
    hostname: '127.0.0.1',
    pathname: '/',
    search: '',
  });
  install('history', { replaceState() {} });
  install('AudioWorkletNode', Worklet);
  install('Worker', Transport);
  install(
    'MessageChannel',
    class {
      port1 = {};
      port2 = {};
    },
  );
  claimNativeSession();
  const context = new Context(),
    sum = context.createGain(),
    master = context.createGain();
  let attached = 0,
    restored = 0;
  const engine = {
    now: 1,
    state: 'running',
    mixContext: context,
    masterMixInput: master,
    start: async () => {},
    onPanic: () => () => {},
    attachStudioRackClock(n: number) {
      assert.equal(n, 256 * 3 + 41);
      attached++;
      return {
        alignedOutput: sum,
        close: () => {
          restored++;
        },
      };
    },
  };
  const studio = demoStudio(),
    [first, second] = studio.tracks;
  const effect = { id: 'chow', name: 'CHOW', parameters: { gain: 0.85 } };
  first.nativeMonitor = { effect: { ...effect }, bypass: true };
  second.nativeMonitor = { effect: { ...effect } };
  const player = new StudioPlayback(engine as never);
  player.setSession(studio);
  const rack = liveTrackRack(engine as never, player);
  const chosen = [first, second].map((t) => ({ trackId: t.id, parameters: { gain: 0.85 } }));
  const releaseIds: string[] = [];
  let counter = 0,
    late = false,
    complete = () => {};
  const turns = async (predicate: () => boolean) => {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    assert.fail('operation did not reach the expected state');
  };
  install('fetch', async (url: string, opts: RequestInit) => {
    if (url.endsWith('/stop')) {
      releaseIds.push(new Headers(opts.headers).get('X-Chromaforge-Live')!);
      return Response.json({ ok: true });
    }
    assert.ok(url.endsWith('/rack/start'));
    assert.deepEqual(JSON.parse(opts.body as string).channels, chosen);
    const n = ++counter;
    if (late)
      await new Promise<void>((res) => {
        complete = res;
      });
    return Response.json({
      id: 'rack-' + n,
      maxLatencyFrames: 41,
      channels: chosen.map((c, i) => ({
        id: 's-' + n + '-' + i,
        trackId: c.trackId,
        latencyFrames: i ? 41 : 36,
      })),
    });
  });
  await rack.start('chow', chosen, frames, lead, [{ id: 'gain', value: 0.5 }]);
  assert.equal(rack.read().mode, 'running');
  assert.equal(attached, 1);
  assert.equal(rack.read().channels[0].bypass, true);
  assert.deepEqual(
    worklets[0].messages.filter((m) => m.type === 'bypass'),
    [{ type: 'bypass', value: true }],
  );
  const undo = {
    ...studio,
    tracks: studio.tracks.map((t) =>
      t.id === first.id ? { ...t, nativeMonitor: { effect: { ...effect, parameters: {} } } } : t,
    ),
  };
  player.setSession(undo);
  const controls = () => workers[0].messages.filter((m) => m.type === 'controls');
  assert.deepEqual(controls(), [{ type: 'controls', delta: { gain: 0.5 } }]);
  assert.equal(rack.read().channels[0].bypass, false);
  player.setSession(undo);
  assert.equal(controls().length, 1);
  assert.equal(workers[1].messages.filter((m) => m.type === 'controls').length, 0);
  player.setSession(studio);
  assert.deepEqual(controls().at(-1), { type: 'controls', delta: { gain: 0.85 } });
  workers[1].onmessage!({ data: { type: 'error', message: 'DSP response failed' } });
  assert.equal(rack.read().mode, 'off');
  assert.equal(restored, 1);
  assert.equal(workers.filter((w) => w.closed).length, 2);
  assert.deepEqual(releaseIds, ['rack-1']);
  assert.match(rack.read().message, /DSP response/);
  late = true;
  const opening = rack.start('chow', chosen, frames, lead);
  await turns(() => counter === 2);
  player.setSession({ ...studio, tracks: studio.tracks.filter((t) => t.id !== first.id) });
  assert.equal(rack.read().mode, 'off');
  assert.match(rack.read().message, /removed/);
  player.setSession(studio);
  const next = rack.start('chow', chosen, frames, lead);
  rack.stop();
  const last = rack.start('chow', chosen, frames, lead);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(counter, 2, 'canceling an intermediate start must still wait for the orphan lease');
  late = false;
  complete();
  await Promise.all([opening, next, last]);
  assert.deepEqual(releaseIds, ['rack-1', 'rack-2']);
  assert.equal(rack.read().mode, 'running');
  assert.equal(attached, 2);
  context.state = 'suspended';
  context.dispatchEvent(new Event('statechange'));
  assert.equal(rack.read().mode, 'off');
  assert.match(rack.read().message, /interrupted/);
  assert.deepEqual(releaseIds, ['rack-1', 'rack-2', 'rack-3']);
  player.dispose();
});

test('long-latency native monitoring retains the light frames for the sound reaching the output', async () => {
  const { StudioStageFrames } = await import('../src/studio/stageFrames');
  const { demoStudio } = await import('../src/studio/model');
  const session = demoStudio(),
    track = session.tracks[0];
  const stage = new StudioStageFrames();
  stage.setMonitorDelay(2.1);
  const frame = (time: number) => ({ time, voices: [{ note: 60, velocity: 0.8, level: 0.7 }] });
  for (let i = 0; i < 110; i++) stage.push(track.id, frame(i / 48));
  assert.equal(stage.frame(0.22, session).length, 1);
  stage.setMonitorDelay(0);
  for (let i = 110; i < 145; i++) stage.push(track.id, frame(i / 48));
  assert.deepEqual(stage.frame(1, session), []);
});
