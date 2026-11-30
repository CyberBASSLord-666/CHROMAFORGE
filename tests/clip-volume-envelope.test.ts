import test from 'node:test';
import assert from 'node:assert/strict';
import { TimelineMixer, type OpenPCM } from '../src/timeline/dsp';
import {
  changeComp,
  moveTimelineTake,
  parseTimeline,
  splitSection,
  type TimelineState,
} from '../src/timeline/model';
import {
  clipGainAt,
  editClipGainPoint,
  parseClipEnvelope,
  type ClipGainPoint,
} from '../src/timeline/clipEnvelope';
import { placeAudioSection } from '../src/studio/arrangeAudio';

const rate = 16000,
  id = 'a'.repeat(64);
const points: ClipGainPoint[] = [
  { second: 0.25, gain: 0.5, curve: 'hold' },
  { second: 0.5, gain: 0.25, curve: 'linear' },
  { second: 1.5, gain: 1.75, curve: 'hold' },
];
function fixture(): TimelineState {
  return parseTimeline({
    version: 1,
    lengthBeats: 8,
    tempo: [
      { beat: 0, bpm: 60 },
      { beat: 2, bpm: 120 },
    ],
    assets: [
      {
        id,
        name: 'Stereo',
        bytes: 4 * rate * 3 + 44,
        channels: 2,
        sampleRate: rate,
        frames: rate * 3,
        duration: 3,
      },
    ],
    tracks: [
      {
        id: 'track',
        name: 'Audio',
        gain: 1,
        pan: 0,
        solo: false,
        mute: false,
        takes: [
          {
            id: 'take',
            name: 'Take',
            assetId: id,
            startBeat: 1,
            warp: [
              { beat: 0, second: 0.25 },
              { beat: 1, second: 0.75 },
              { beat: 3, second: 2.25 },
            ],
          },
        ],
        sections: [
          { id: 'comp', takeId: 'take', startBeat: 1, endBeat: 4, volumeEnvelope: points },
        ],
      },
    ],
  });
}
test('clip volume parses bounded, unique source seconds and outgoing hold/linear points', () => {
  assert.equal(clipGainAt([], 1), 1);
  assert.equal(clipGainAt(points, 0), 0.5);
  assert.equal(clipGainAt(points, 0.499), 0.5);
  assert.equal(clipGainAt(points, 0.5), 0.25);
  assert.equal(clipGainAt(points, 1), 1);
  assert.equal(clipGainAt(points, 8), 1.75);
  for (const bad of [
    [{ second: 0, gain: -1, curve: 'hold' }],
    [{ second: 0, gain: 0.1, curve: 'sine' }],
    [{ second: 8, gain: 1, curve: 'hold' }],
    [points[0], points[0]],
    new Array(129).fill(points[0]),
    [{ second: NaN, gain: 1, curve: 'hold' }],
  ])
    assert.throws(() => parseClipEnvelope(bad, 3));
  assert.throws(() => editClipGainPoint(points, null, points[0], 3));
  assert.deepEqual(editClipGainPoint(points, 1, null, 3), [points[0], points[2]]);
  assert.equal(points.length, 3);
  const doc = fixture();
  assert.deepEqual(parseTimeline(JSON.parse(JSON.stringify(doc))), doc);
  delete doc.tracks[0].sections[0].volumeEnvelope;
  assert.deepEqual(parseTimeline(doc), doc);
});

test('applying, moving, splitting and duplicating a comp section keep its source-anchored volume', () => {
  const s = fixture();
  const check = (state: TimelineState) =>
    state.tracks[0].sections.forEach((c) => assert.deepEqual(c.volumeEnvelope, points));
  check(changeComp(s, 'track', 'take', 1.2, 3.8, 'comp'));
  check(moveTimelineTake(s, 'track', 'take', 1.4));
  check({ ...s, tracks: [splitSection(s.tracks[0], 'comp', 2)] });
  const copied = placeAudioSection(s, 'track', s.tracks[0].sections[0], 4.5, 6, true).timeline;
  check(copied);
  assert.notEqual(
    copied.tracks[0].sections[0].volumeEnvelope,
    copied.tracks[0].sections[1].volumeEnvelope,
  );
});

test('warped stereo section gains follow original source seconds through tempo changes, crop, split and seek', async () => {
  const s = fixture();
  const dry = parseTimeline(s);
  delete dry.tracks[0].sections[0].volumeEnvelope;
  const split = { ...s, tracks: [splitSection(s.tracks[0], 'comp', 1.877)] };
  const different = parseTimeline(split);
  delete different.tracks[0].sections[1].volumeEnvelope;
  const open: OpenPCM = async () => ({
    readFrames: async (start, n) =>
      [0.15, -0.33].map((scale) =>
        Float32Array.from({ length: n }, (_, i) => scale * Math.sin(((start + i) * Math.PI) / 40)),
      ),
  });
  const render = async (state: TimelineState, track?: string) =>
    new TimelineMixer(state, rate, open, track).read(rate, rate * 2);
  const [base, wet, cut, local] = await Promise.all([
    render(dry),
    render(s),
    render(split, 'track'),
    render(different),
  ]);
  assert.deepEqual(cut, wet);
  for (let i = 0; i < rate * 2; i++) {
    const time = i / rate;
    const source = time < 1 ? 0.25 + time * 0.5 : 0.75 + (time - 1) * 1.5;
    const gain = clipGainAt(points, source);
    for (let ch = 0; ch < 2; ch++) {
      assert.ok(Math.abs(wet[ch][i] - base[ch][i] * gain) < 1e-7);
      assert.ok(
        Math.abs(local[ch][i] - (i < Math.round(0.877 * rate) ? wet[ch][i] : base[ch][i])) < 1e-7,
      );
    }
  }
  const wetPlayer = new TimelineMixer(s, rate, open),
    dryPlayer = new TimelineMixer(dry, rate, open);
  // Test independent random access against the matched dry stream at the same seek.
  for (const i of [40666, 20000, 36000]) {
    const [a, b] = await Promise.all([wetPlayer.read(i, 311), dryPlayer.read(i, 311)]);
    const time = i / rate - 1,
      source = time < 1 ? 0.25 + time * 0.5 : 0.75 + (time - 1) * 1.5;
    assert.ok(Math.abs(a[0][0] - b[0][0] * clipGainAt(points, source)) < 1e-7);
  }
});

test('source-time pan accepts ordered bipolar points, comp edits, tempo warps and independent copies', async () => {
  const { clipPanAt, parseClipPanEnvelope, editClipPanPoint } = await import(
    '../src/timeline/clipEnvelope'
  );
  const pan = parseClipPanEnvelope(
    [
      { second: 0.25, pan: -1, curve: 'hold' },
      { second: 0.6, pan: -0.8, curve: 'linear' },
      { second: 1.4, pan: 0.8, curve: 'hold' },
    ],
    3,
  );
  assert.equal(clipPanAt([], 1), 0);
  assert.equal(clipPanAt(pan, 0), -1);
  assert.equal(clipPanAt(pan, 0.59), -1);
  assert.ok(Math.abs(clipPanAt(pan, 1)) < 1e-12);
  assert.equal(clipPanAt(pan, 2), 0.8);
  for (const invalid of [-1.01, 1.01, '0', NaN, Infinity, undefined])
    assert.throws(() => parseClipPanEnvelope([{ second: 0, pan: invalid, curve: 'hold' }], 3));
  assert.throws(() => parseClipPanEnvelope([pan[1], pan[0]], 3));
  assert.throws(() => editClipPanPoint(pan, null, pan[2], 3));
  assert.throws(() => parseClipPanEnvelope(new Array(129).fill(pan[1]), 3));
  assert.deepEqual(editClipPanPoint(pan, 1, null, 3), [pan[0], pan[2]]);

  const s = fixture();
  s.tracks[0].sections[0].panEnvelope = pan;
  for (const state of [
    parseTimeline(s),
    changeComp(s, 'track', 'take', 1.2, 3.8, 'comp'),
    moveTimelineTake(s, 'track', 'take', 1.4),
    placeAudioSection(s, 'track', s.tracks[0].sections[0], 4.5, 6, true).timeline,
  ]) {
    for (const section of state.tracks[0].sections) assert.deepEqual(section.panEnvelope, pan);
  }
  const split = { ...s, tracks: [splitSection(s.tracks[0], 'comp', 1.877)] };
  const dry = parseTimeline(s);
  delete dry.tracks[0].sections[0].panEnvelope;
  const trackPan = 0.2;
  s.tracks[0].pan = trackPan;
  split.tracks[0].pan = trackPan;
  const open: OpenPCM = async () => ({
    readFrames: async (start, count) =>
      [0.24, -0.11].map((amp) =>
        Float32Array.from({ length: count }, (_, i) => amp * Math.sin((start + i) * 0.03)),
      ),
  });
  const render = (state: TimelineState, track?: string) =>
    new TimelineMixer(state, rate, open, track).read(rate, 2 * rate);
  const [base, wet, stem] = await Promise.all([render(dry), render(s), render(split, 'track')]);
  assert.deepEqual(stem, wet);
  let energy = 0;
  for (let i = 0; i < 2 * rate; i++) {
    const t = i / rate,
      source = t < 1 ? 0.25 + 0.5 * t : 0.75 + (t - 1) * 1.5;
    const p = Math.min(1, trackPan + clipPanAt(pan, source));
    const a = ((p < 0 ? 1 + p : p) * Math.PI) / 2,
      l = base[0][i],
      r = base[1][i];
    const expected =
      p < 0 ? [l + r * Math.cos(a), r * Math.sin(a)] : [l * Math.cos(a), r + l * Math.sin(a)];
    for (let ch = 0; ch < 2; ch++) assert.ok(Math.abs(wet[ch][i] - expected[ch]) < 1e-7);
    energy += wet[1][i] ** 2;
  }
  assert.ok(energy > 10);
  const mixed = parseTimeline(split);
  delete mixed.tracks[0].sections[1].panEnvelope;
  mixed.tracks[0].pan = 0;
  const saved = new TimelineMixer(mixed, rate, open);
  const [late, reference] = await Promise.all([
    saved.read(2 * rate, 1024),
    new TimelineMixer(dry, rate, open).read(2 * rate, 1024),
  ]);
  assert.deepEqual(late, reference);
});

test('mono equal-power and stereo balance envelopes preserve the selected pan law at every frame', async () => {
  for (const channels of [1, 2] as const) {
    const s = fixture(),
      t = s.tracks[0],
      c = t.sections[0];
    s.assets[0].channels = channels;
    s.assets[0].bytes = s.assets[0].frames * channels * 2 + 44;
    t.panLaw = channels === 2 ? 'constant-power-balance' : undefined;
    t.pan = 0.5;
    c.panEnvelope = [{ second: 0, pan: 1, curve: 'hold' }];
    const open: OpenPCM = async () => ({
      readFrames: async (_start, n) =>
        Array.from({ length: channels }, (_, ch) => new Float32Array(n).fill(ch ? -0.15 : 0.25)),
    });
    const [l, r] = await new TimelineMixer(s, rate, open).read(Math.round(1.7 * rate), 1234);
    assert.ok(l.every((n) => n === 0));
    assert.ok(r.every((n) => (channels === 2 ? n < -0.01 : n > 0.01)));
    c.panEnvelope[0].pan = -0.5; // Clip movement is relative to the fixed track position.
    const [centerL, centerR] = await new TimelineMixer(s, rate, open).read(
      Math.round(1.7 * rate),
      1234,
    );
    for (let i = 0; i < l.length; i++) {
      assert.ok(Math.abs(centerR[i] * Math.SQRT2 - r[i]) < 1e-7);
      if (channels === 1) assert.equal(centerL[i], centerR[i]);
      else assert.ok(centerL[i] > 0.01);
    }
  }
});
