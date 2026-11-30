import test from 'node:test';
import assert from 'node:assert/strict';
import { TakeAudition, takeAuditionRange } from '../src/timeline/takeAudition';
import type { TimelineAsset, TimelineTake } from '../src/timeline/model';

const asset: TimelineAsset = {
  id: 'a'.repeat(64),
  name: 'Original stereo.wav',
  duration: 12,
  sampleRate: 8000,
  channels: 2,
  frames: 96000,
  bytes: 384044,
};
const take: TimelineTake = {
  id: 'alt',
  name: 'Alternate pass',
  assetId: asset.id,
  startBeat: 10,
  warp: [
    { beat: 0, second: 2 },
    { beat: 2, second: 3 },
    { beat: 4, second: 8 },
  ],
};

test('warp, trim and cursor identify exact native source frames without reading beyond the take or three seconds', () => {
  assert.deepEqual(takeAuditionRange(take, asset, 11), {
    frame: 20000,
    frames: 24000,
    beat: 11,
    sourceSecond: 2.5,
    takeSecond: 0.5,
  });
  assert.deepEqual(takeAuditionRange(take, asset, 13.5), {
    frame: 54000,
    frames: 10000,
    beat: 13.5,
    sourceSecond: 6.75,
    takeSecond: 4.75,
  });
  for (const beat of [9.9, 14, 16, Infinity, NaN])
    assert.throws(() => takeAuditionRange(take, asset, beat));
  assert.throws(() => takeAuditionRange(take, { ...asset, id: 'b' }, 12));
});
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
function graph() {
  let panic: (() => void) | undefined;
  const buffers: Float32Array[][] = [],
    starts: number[] = [],
    stops: number[] = [],
    destinations: unknown[] = [];
  const ctx = Object.assign(new EventTarget(), {
    currentTime: 7,
    state: 'running',
    createBuffer(channels: number, frames: number, rate: number) {
      const output = Array.from({ length: channels }, () => new Float32Array(frames));
      buffers.push(output);
      return {
        duration: frames / rate,
        copyToChannel(v: Float32Array, ch: number) {
          output[ch].set(v);
        },
      };
    },
    createBufferSource() {
      return {
        buffer: undefined,
        onended: null,
        connect() {},
        disconnect() {},
        start(when: number) {
          starts.push(when);
        },
        stop(when: number) {
          stops.push(when);
        },
      };
    },
    createGain() {
      return {
        context: ctx,
        gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelAndHoldAtTime() {} },
        connect(node: unknown) {
          destinations.push(node);
        },
        disconnect() {},
      };
    },
  });
  const master = {} as AudioNode;
  const engine = {
    state: 'running',
    mixContext: ctx as unknown as BaseAudioContext,
    masterMixInput: master,
    onPanic(fn: () => void) {
      panic = fn;
      return () => {
        panic = undefined;
      };
    },
  };
  return { engine, ctx, buffers, starts, stops, destinations, master, panic: () => panic?.() };
}
const signal = (first: number, count: number) =>
  [0.2, -0.35].map((level) =>
    Float32Array.from({ length: count }, (_, i) => level * Math.sin((first + i) * 0.017)),
  );
test('preview schedules only the requested source PCM with separate stereo channels, cancellation, panic and context interruption', async () => {
  const g = graph();
  const reads: {
    first: number;
    count: number;
    resolve: (channels: Float32Array<ArrayBuffer>[]) => void;
  }[] = [];
  const preview = new TakeAudition(
    g.engine,
    async () => {},
    (_asset, first, count) => new Promise((resolve) => reads.push({ first, count, resolve })),
  );
  preview.play(take, asset, 10);
  await tick();
  for (let i = 0; i < 80; i++) preview.play(take, asset, 11 + i / 100);
  assert.equal(reads.length, 1); // Only the newest requested position can follow the active read.
  preview.stop();
  reads[0].resolve(signal(reads[0].first, reads[0].count));
  await tick();
  assert.equal(reads.length, 1);
  assert.equal(g.starts.length, 0);
  preview.play(take, asset, 12);
  await tick();
  preview.play(take, asset, 13);
  await tick();
  assert.equal(reads.length, 2);
  reads[1].resolve(signal(reads[1].first, reads[1].count));
  await tick();
  assert.equal(reads.length, 3);
  assert.equal(reads[2].first, 44000);
  const selected = signal(reads[2].first, reads[2].count);
  reads[2].resolve(selected);
  await tick();
  assert.equal(preview.getSnapshot().state, 'playing');
  assert.deepEqual(g.buffers, [selected]);
  assert.ok(g.buffers[0][0].some((v) => v > 0.12));
  assert.ok(g.buffers[0][1].some((v) => v < -0.2));
  assert.deepEqual(g.starts, [7]);
  assert.deepEqual(g.destinations, [g.master]);
  g.panic();
  assert.equal(preview.getSnapshot().state, 'idle');
  assert.deepEqual(g.stops, [7.004]);
  preview.play(take, asset, 12);
  await tick();
  reads[3].resolve(signal(reads[3].first, reads[3].count));
  await tick();
  g.ctx.state = 'suspended';
  g.ctx.dispatchEvent(new Event('statechange'));
  assert.equal(preview.getSnapshot().state, 'idle');
  preview.dispose();
  preview.play(take, asset, 11);
  await tick();
  assert.equal(reads.length, 4);
});
test('missing source or failed audio startup is visible and a later request can recover', async () => {
  const g = graph();
  let ready = false,
    stored = false;
  g.engine.state = 'off';
  const preview = new TakeAudition(
    g.engine,
    async () => {
      if (!ready) throw Error('Audio access failed');
      g.engine.state = 'running';
    },
    async (_asset, first, count) => {
      if (!stored) throw Error('Missing original WAV');
      return signal(first, count);
    },
  );
  preview.play(take, asset, 10);
  await tick();
  assert.match(preview.getSnapshot().error!, /Audio access/);
  ready = true;
  preview.play(take, asset, 10);
  await tick();
  assert.match(preview.getSnapshot().error!, /Missing original/);
  stored = true;
  preview.play(take, asset, 10);
  await tick();
  assert.equal(preview.getSnapshot().state, 'playing');
  preview.dispose();
});
