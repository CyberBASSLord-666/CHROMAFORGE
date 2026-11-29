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
