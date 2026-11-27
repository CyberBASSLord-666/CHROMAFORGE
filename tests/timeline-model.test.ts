import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addTimelineTake,
  addTimelineTrack,
  beatToSeconds,
  changeComp,
  changeTempoPoint,
  changeWarpMarker,
  emptyTimeline,
  moveTimelineTake,
  parseTimeline,
  parseTimelineAsset,
  removeTimelineTake,
  removeTimelineTrack,
  secondsToBeat,
  setTimelineLength,
  setTimelineTrack,
  sourceAtBeat,
  splitSection,
  takeEnd,
  tempoAtBeat,
  TIMELINE_LIMITS,
  type TimelineAsset,
  type TimelineState,
} from '../src/timeline/model';

const source = (letter: string, duration = 4): TimelineAsset => ({
  id: letter.repeat(64),
  name: letter + '.wav',
  bytes: 44 + duration * 16000 * 2,
  sampleRate: 16000,
  channels: 1,
  frames: duration * 16000,
  duration,
});
function pair() {
  let s = addTimelineTake(emptyTimeline(), null, source('a'), 0);
  s = addTimelineTake(s, s.tracks[0].id, source('b'), 0);
  return s;
}
const shape = (s: TimelineState) =>
  s.tracks[0].sections.map((c) => [
    s.tracks[0].takes.find((t) => t.id === c.takeId)!.name,
    c.startBeat,
    c.endBeat,
  ]);

test('stepped timeline tempo conversion is continuous and invertible at fractional positions, steps and after the map', () => {
  const tempo = [
    { beat: 0, bpm: 120 },
    { beat: 3.25, bpm: 90 },
    { beat: 20, bpm: 240 },
  ];
  for (const beat of [-1, 0, 1, 3.25, 3.25001, 19.999999, 20, 20.0001, 500])
    assert.ok(Math.abs(secondsToBeat(beatToSeconds(beat, tempo), tempo) - beat) < 1e-9);
  assert.equal(beatToSeconds(3.25, tempo), 1.625);
  assert.equal(tempoAtBeat(3.249999, tempo), 120);
  assert.equal(tempoAtBeat(3.25, tempo), 90);
});
test('import across tempo changes maps unchanged PCM time to the clock, deduplicates originals and extends length', () => {
  let s = changeTempoPoint(emptyTimeline(120), null, { beat: 4, bpm: 60 });
  s = addTimelineTake(s, null, source('a'), 2);
  const k = s.tracks[0].takes[0];
  assert.deepEqual(k.warp, [
    { beat: 0, second: 0 },
    { beat: 2, second: 1 },
    { beat: 5, second: 4 },
  ]);
  assert.equal(takeEnd(k), 7);
  for (const b of [2, 2.5, 4, 6, 7])
    assert.equal(sourceAtBeat(k, b), beatToSeconds(b, s.tempo) - 1);
  s = addTimelineTake(s, s.tracks[0].id, source('a'), 70);
  assert.equal(s.assets.length, 1);
  assert.equal(s.lengthBeats, 76);
  assert.equal(s.tracks[0].takes.length, 2);
});
test('overlapping takes, split, edit/replace and source moves preserve the remaining audible and original take data', () => {
  let s = pair();
  const t = s.tracks[0],
    a = t.takes[0],
    b = t.takes[1];
  const raw = JSON.stringify(t.takes);
  s = changeComp(s, t.id, a.id, 2, 6);
  assert.deepEqual(shape(s), [
    ['b.wav', 0, 2],
    ['a.wav', 2, 6],
    ['b.wav', 6, 8],
  ]);
  s = setTimelineTrack(s, splitSection(s.tracks[0], s.tracks[0].sections[1].id, 4));
  const middle = s.tracks[0].sections[2];
  s = changeComp(s, t.id, b.id, 4.5, 5.5, middle.id);
  assert.deepEqual(shape(s), [
    ['b.wav', 0, 2],
    ['a.wav', 2, 4],
    ['b.wav', 4.5, 5.5],
    ['b.wav', 6, 8],
  ]);
  assert.equal(JSON.stringify(s.tracks[0].takes), raw);
  s = moveTimelineTake(s, t.id, a.id, 2);
  assert.deepEqual(shape(s), [
    ['b.wav', 0, 2],
    ['a.wav', 4, 6],
    ['b.wav', 6, 8],
  ]);
  assert.equal(sourceAtBeat(s.tracks[0].takes[0], 4), 1);
  assert.deepEqual(s.assets, [source('a'), source('b')]);
  assert.deepEqual(parseTimeline(JSON.parse(JSON.stringify(s))), s);
});
test('warp editing uses relative beats and original seconds, rejects reversed and out-of-source anchors and retains unaffected comps', () => {
  let s = addTimelineTake(emptyTimeline(), null, source('a'), 2),
    t = s.tracks[0],
    id = t.takes[0].id;
  s = changeWarpMarker(s, t.id, id, null, { beat: 4, second: 1 });
  const k = s.tracks[0].takes[0];
  assert.equal(sourceAtBeat(k, 6), 1);
  assert.equal(sourceAtBeat(k, 8), 2.5);
  assert.equal(sourceAtBeat(k, 9), 3.25);
  assert.throws(() => changeWarpMarker(s, t.id, id, 1, { beat: 9, second: 1 }));
  assert.throws(() => changeWarpMarker(s, t.id, id, 1, { beat: 4, second: 5 }));
  assert.throws(() => changeWarpMarker(s, t.id, id, 0, null));
  s = changeWarpMarker(s, t.id, id, 1, null);
  s = changeWarpMarker(s, t.id, id, 1, { beat: 10, second: 4 });
  assert.equal(s.tracks[0].sections[0].endBeat, 12);
  s = addTimelineTake(s, t.id, source('b', 1), 11);
  s = changeWarpMarker(s, t.id, id, 1, { beat: 12, second: 4 });
  assert.deepEqual(shape(s), [
    ['a.wav', 2, 11],
    ['b.wav', 11, 13],
  ]);
  s = changeWarpMarker(s, t.id, id, 1, { beat: 4, second: 4 });
  assert.deepEqual(shape(s), [
    ['a.wav', 2, 6],
    ['b.wav', 11, 13],
  ]);
});
test('tempo and length edits validate boundaries and retain take warp positions intact', () => {
  let s = pair();
  const takes = s.tracks[0].takes;
  s = changeTempoPoint(s, null, { beat: 4, bpm: 60 });
  assert.equal(beatToSeconds(8, s.tempo), 6);
  assert.deepEqual(s.tracks[0].takes, takes);
  assert.throws(() => setTimelineLength(s, 7));
  assert.throws(() => changeTempoPoint(s, 0, null));
  assert.throws(() => changeTempoPoint(s, null, { beat: 4, bpm: 80 }));
  assert.throws(() => changeTempoPoint(s, 0, { beat: 0.5, bpm: 90 }));
  assert.equal(changeTempoPoint(s, 0, s.tempo[0]), s);
  assert.equal(setTimelineLength(s, 9).lengthBeats, 9);
});
test('removing audio lanes retains shared source metadata and never changes the earlier project state', () => {
  const original = pair();
  let s = addTimelineTrack(original);
  s = addTimelineTake(s, s.tracks[1].id, source('a'), 0);
  s = removeTimelineTake(s, s.tracks[0].id, s.tracks[0].takes[0].id);
  assert.equal(s.assets.length, 2);
  s = removeTimelineTrack(s, s.tracks[1].id);
  assert.deepEqual(
    s.assets.map((a) => a.name),
    ['b.wav'],
  );
  assert.equal(original.tracks[0].takes.length, 2);
});
test('project parsing rejects dangling references, excess tracks, overlapping comps, broken audio metadata and unbounded coordinates', () => {
  const s = pair(),
    t = s.tracks[0],
    bad = (tweak: Partial<TimelineState>) => assert.throws(() => parseTimeline({ ...s, ...tweak }));
  bad({ tracks: [...Array(TIMELINE_LIMITS.tracks + 1).fill(t)] });
  bad({ assets: [] });
  bad({ lengthBeats: Infinity });
  bad({ tracks: [{ ...t, sections: [...t.sections, { ...t.sections[0], id: 'overlap' }] }] });
  bad({ tracks: [{ ...t, takes: [...t.takes, { ...t.takes[0] }] }] });
  assert.throws(() => parseTimelineAsset({ ...source('a'), frames: 10 }));
  assert.throws(() => parseTimelineAsset({ ...source('a'), id: '../file' }));
  assert.throws(() => addTimelineTake(s, 'missing', source('a'), 0));
  assert.throws(() => addTimelineTake(s, t.id, { ...source('a'), bytes: 10 }, 0));
  assert.throws(() => changeComp(s, t.id, t.takes[0].id, 2, 10));
});

test('long-session edits respect two-hour playback/export bounds, including a take ending between bars', () => {
  const blank = emptyTimeline(97.25);
  const twoHours = addTimelineTake(blank, null, source('a', 7200), 0);
  assert.ok(Math.abs(beatToSeconds(twoHours.lengthBeats, twoHours.tempo) - 7200) < 1e-8);
  assert.throws(() => setTimelineLength(twoHours, twoHours.lengthBeats + 1), /two hours/);
  assert.throws(() => changeTempoPoint(twoHours, 0, { beat: 0, bpm: 96 }), /two hours/);
  assert.throws(() => addTimelineTake(blank, null, source('a', 7200), 1), /two hours/);
});

test('track pan law survives JSON and track edits, and legacy projects omit the default', () => {
  const original = pair(),
    track = original.tracks[0];
  assert.equal(Object.hasOwn(track, 'panLaw'), false);
  const withLaw = setTimelineTrack(original, { ...track, panLaw: 'constant-power-balance' });
  assert.equal(withLaw.tracks[0].panLaw, 'constant-power-balance');
  assert.deepEqual(parseTimeline(JSON.parse(JSON.stringify(withLaw))), withLaw);
  assert.deepEqual(
    setTimelineTrack(withLaw, { ...withLaw.tracks[0], panLaw: undefined }),
    original,
  );
  assert.deepEqual(
    parseTimeline({ ...original, tracks: [{ ...track, panLaw: 'stereo-pan' }] }),
    original,
  );
  assert.throws(
    () => parseTimeline({ ...original, tracks: [{ ...track, panLaw: 'unknown-law' }] }),
    /pan law/,
  );
});
