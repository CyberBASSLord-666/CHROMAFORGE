import assert from 'node:assert/strict';
import test from 'node:test';
import { TimelineMixer, type OpenPCM } from '../src/timeline/dsp';
import {
  emptyTimeline,
  type TimelineState,
  type TimelineTake,
  type TimelineTrack,
} from '../src/timeline/model';

const RATE = 24000;
function fixture(
  seconds: number,
  signal: (time: number, ch: number) => number,
  channels: 1 | 2 = 1,
  inputRate = RATE,
) {
  const frames = Math.round(seconds * inputRate);
  const pcm = Array.from({ length: channels }, (_, ch) =>
    Float32Array.from({ length: frames }, (_, i) => signal(i / inputRate, ch)),
  );
  const s = emptyTimeline(60);
  s.lengthBeats = seconds;
  s.assets.push({
    id: 'pcm',
    duration: seconds,
    frames,
    sampleRate: inputRate,
    channels,
    bytes: frames * channels * 2,
    name: 'Probe',
  });
  const take: TimelineTake = {
    id: 'one',
    name: 'Tone',
    assetId: 'pcm',
    startBeat: 0,
    warp: [
      { beat: 0, second: 0 },
      { beat: seconds, second: seconds },
    ],
  };
  const track: TimelineTrack = {
    id: 'left',
    name: 'Source',
    mute: false,
    solo: false,
    gain: 1,
    pan: -1,
    takes: [take],
    sections: [{ id: 'one', takeId: 'one', startBeat: 0, endBeat: seconds }],
  };
  s.tracks.push(track);
  const calls: { start: number; count: number }[] = [];
  const open: OpenPCM = async () => ({
    readFrames: async (start, count) => {
      calls.push({ start, count });
      return pcm.map((x) => x.slice(start, start + count));
    },
  });
  return { s, take, track, open, calls, pcm };
}
const hz = (p: Float32Array, from: number, to: number, rate = RATE) => {
  const lo = Math.round(from * rate),
    hi = Math.round(to * rate);
  const crossings: number[] = [];
  for (let i = lo + 1; i < hi; i++)
    if (p[i - 1] < 0 && p[i] >= 0) crossings.push(i - p[i] / (p[i] - p[i - 1]));
  return ((crossings.length - 1) * rate) / (crossings.at(-1)! - crossings[0]);
};
const noiseLevel = (a: Float32Array) => Math.sqrt(a.reduce((n, v) => n + v * v, 0) / a.length);
async function render(t: TimelineState, open: OpenPCM, n: number, step: number, id?: string) {
  const mix = new TimelineMixer(t, RATE, open, id),
    out = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i += step) {
    const block = await mix.read(i, Math.min(step, n - i));
    for (const c of [0, 1]) out[c].set(block[c], i);
  }
  return out;
}
test('local warp anchors and tempo changes preserve two sine pitches and stereo phase at their new absolute positions', async () => {
  const { s, take, track, open } = fixture(
    3,
    (t, ch) => (ch ? -1 : 1) * 0.3 * Math.sin(2 * Math.PI * (t < 1 ? 220 * t : 550 * (t - 1))),
    2,
  );
  track.pan = 0;
  s.tempo = [
    { beat: 0, bpm: 60 },
    { beat: 2, bpm: 120 },
  ];
  s.lengthBeats = 4;
  take.warp = [
    { beat: 0, second: 0 },
    { beat: 2, second: 1 },
    { beat: 4, second: 3 },
  ];
  track.sections[0].endBeat = 4;
  const out = await render(s, open, 3 * RATE, 4777);
  assert.ok(Math.abs(hz(out[0], 0.25, 1.7) - 220) < 2);
  assert.ok(Math.abs(hz(out[0], 2.15, 2.85) - 550) < 6);
  assert.ok(noiseLevel(out[0].subarray(RATE / 2, RATE)) > 0.18);
  for (let i = 300; i < out[0].length - 300; i += 53)
    assert.ok(Math.abs(out[0][i] + out[1][i]) < 1e-5);
  const other = await render(s, open, 3 * RATE, 6011);
  assert.deepEqual(out, other, 'quantum size must not move grains or warp anchors');
});
test('unity-rate PCM preserves transient sample timing after a delayed comp start, with bounded random-access reads', async () => {
  const { s, take, track, open, calls } = fixture(30, (t) =>
    Math.abs(t - 20.1) < 0.00001 ? 0.8 : 0,
  );
  s.lengthBeats = 4;
  take.startBeat = 1;
  take.warp = [
    { beat: 0, second: 20 },
    { beat: 1, second: 21 },
  ];
  track.sections[0] = { id: 'late', takeId: take.id, startBeat: 1, endBeat: 2 };
  const [l, r] = await render(s, open, 3 * RATE, 3101);
  assert.equal(l.indexOf(Math.max(...l.subarray(RATE, 2 * RATE))), Math.round(1.1 * RATE));
  assert.ok(l[Math.round(1.1 * RATE)] > 0.79);
  assert.ok(r.every((v) => v === 0));
  assert.ok(calls.every((c) => c.start >= 19 * RATE && c.count <= 8192));
});
test('comp joins suppress discontinuities; isolated stems retain pan and gain independently from mute and solo', async () => {
  const { s, take, track, open } = fixture(3, (t) => (t < 1.5 ? 0.8 : -0.8));
  const other: TimelineTake = {
    ...take,
    id: 'comp',
    startBeat: 1,
    warp: [
      { beat: 0, second: 2 },
      { beat: 1, second: 3 },
    ],
  };
  track.takes.push(other);
  track.sections[0].endBeat = 1;
  track.sections.push({ id: 'right', takeId: other.id, startBeat: 1, endBeat: 2 });
  const muted = { ...track, id: 'other', gain: 0.25, pan: 1, mute: true };
  s.tracks.push(muted);
  const [l, r] = await render(s, open, 2 * RATE, 8192);
  assert.ok(r.every((v) => v === 0));
  assert.ok(l[RATE - 1] > 0.79 && l[RATE + 240] < -0.79);
  for (let i = RATE - 200; i < RATE + 300; i++)
    assert.ok(Math.abs(l[i + 1] - l[i]) < 0.024, 'adjacent PCM never jumps at comp join');
  const isolated = await render(s, open, 2 * RATE, 8192, muted.id);
  assert.ok(isolated[1][RATE / 3] > 0.199);
  assert.ok(noiseLevel(isolated[0]) < 1e-7);
});
test('source-rate conversion preserves passband pitch and suppresses out-of-band folds', async () => {
  const { s, open } = fixture(
    1,
    (t) => 0.3 * Math.sin(2 * Math.PI * 400 * t) + 0.4 * Math.sin(2 * Math.PI * 22500 * t),
    1,
    96000,
  );
  const [wave] = await render(s, open, RATE, 4096);
  const mag = (f: number) => {
    let a = 0,
      b = 0;
    for (let i = RATE / 4; i < (RATE * 3) / 4; i++) {
      a += wave[i] * Math.cos((2 * Math.PI * f * i) / RATE);
      b += wave[i] * Math.sin((2 * Math.PI * f * i) / RATE);
    }
    return (4 * Math.hypot(a, b)) / RATE;
  };
  assert.ok(mag(400) > 0.29);
  assert.ok(mag(1500) < 0.012, 'aliased 22.5kHz component should be attenuated');
});

test('optional center-unity balance keeps stereo sides separate and duplicates mono before its sinusoidal gains', async () => {
  for (const [channels, left, right] of [
    [1, 0.375, 0.375],
    [2, 0.375, 0.375],
    [2, 0.625, -0.25],
    [2, 0, 0.375],
  ] as const) {
    const { s, track, open } = fixture(1, (_, ch) => (ch ? right : left), channels);
    track.panLaw = 'constant-power-balance';
    for (const pan of [-1, -0.5, 0, 0.5, 1]) {
      track.pan = pan;
      const [l, r] = await new TimelineMixer(s, RATE, open).read(1000, 8);
      const angle = ((pan + 1) * Math.PI) / 4;
      const expectedLeft = pan === 1 ? 0 : pan === 0 ? left : left * Math.SQRT2 * Math.cos(angle);
      const expectedRight =
        pan === -1 ? 0 : pan === 0 ? right : right * Math.SQRT2 * Math.sin(angle);
      assert.ok(
        l.every((v) => v === Math.fround(expectedLeft)),
        'left at pan ' + pan,
      );
      assert.ok(
        r.every((v) => v === Math.fround(expectedRight)),
        'right at pan ' + pan,
      );
    }
  }
});

test('64 concurrent Timeline lanes sum without loss, and the last lane can be soloed or muted', async (t) => {
  const frames = RATE;
  const { s, track, open, pcm } = fixture(1, (at) => Math.sin(2 * Math.PI * 401 * at) / 128);
  s.tracks = Array.from({ length: 64 }, (_, i) => ({ ...track, id: 'mic-' + (i + 1) }));
  const started = performance.now();
  const [mix] = await render(s, open, frames, 1024);
  const elapsed = performance.now() - started;
  for (let i = 512; i < frames - 512; i++) assert.equal(mix[i], 64 * pcm[0][i]);
  const last = s.tracks.at(-1)!;
  last.solo = true;
  const [solo] = await render(s, open, frames, 1024);
  for (let i = 512; i < frames - 512; i++) assert.equal(solo[i], pcm[0][i]);
  last.mute = true;
  const [muted] = await render(s, open, frames, 1024);
  assert.ok(muted.every((v) => v === 0));
  t.diagnostic('Rendered 64 mono lanes × ' + frames + ' samples to stereo in ' + elapsed.toFixed(1) + ' ms');
});
