import test from 'node:test';
import assert from 'node:assert/strict';
import { Track, finishMidi } from '../src/loop/smf';
import { previewMidiSong, buildStudioSong } from '../src/composer/songImport';
import { emptyStudio, parseStudio } from '../src/studio/model';
import {
  parseConductor,
  studioTempoMap,
  studioMeterMap,
  studioBeatToSeconds,
  studioSecondsToBeat,
  studioBarBeat,
  studioBarCount,
  arrangementEndBeat,
  arrangementGridEndBeat,
  withEditedStudioEnd,
} from '../src/studio/conductor';

const part = (us: number, ppq = 997) => {
  const t = new Track();
  t.event(0, [0x90, 60, 104]);
  t.meta(337, 0x58, [5, 3, 36, 8]);
  t.meta(387, 0x51, [7, 161, 32]);
  t.meta(387, 0x51, [us >>> 16, (us >>> 8) & 255, us & 255]);
  t.event(ppq, [0x80, 60, 0]);
  return previewMidiSong(finishMidi([t.finish(ppq + 69)], ppq));
};
test('source conductor retains file ticks, effective last tempo on a tick, FF58 notation, and exact end under both import policies', () => {
  const preview = part(508873);
  const { studio } = buildStudioSong(preview, preview.parts, 96);
  assert.equal(studio.conductor!.sourcePpq, 997);
  assert.deepEqual(studioTempoMap(studio, 96), [
    { beat: 0, bpm: 120 },
    { beat: 387 / 997, bpm: 60_000_000 / 508873 },
  ]);
  assert.equal(Math.round(60_000_000 / studio.conductor!.tempo[1].bpm), 508873);
  assert.deepEqual(studioMeterMap(studio)[1], {
    beat: 337 / 997,
    numerator: 5,
    denominator: 8,
    clocksPerClick: 36,
    thirtySecondsPerQuarter: 8,
  });
  assert.equal(arrangementEndBeat(studio), 1066 / 997);
  assert.equal(arrangementGridEndBeat(studio), 4);
  assert.deepEqual(parseStudio(JSON.parse(JSON.stringify(studio))), studio);
  const fixed = buildStudioSong(preview, preview.parts, 96, 'project').studio;
  assert.deepEqual(fixed.conductor, { ...studio.conductor, tempo: [] });
  assert.deepEqual(studioTempoMap(fixed, 96), [{ beat: 0, bpm: 96 }]);
});
test('invalid or unsupported source tempo can still be imported at project tempo; a final instantaneous strike occupies one file tick', () => {
  for (const us of [1, 0]) {
    const p = part(us);
    assert.ok(p.sourceTempoError);
    assert.throws(() => buildStudioSong(p, p.parts, 110), /project tempo/);
    assert.equal(buildStudioSong(p, p.parts, 110, 'project').studio.conductor?.meter.length, 2);
  }
  const t = new Track();
  t.event(0, [0x99, 37, 90]);
  const p = previewMidiSong(finishMidi([t.finish(0)], 333));
  assert.equal(p.conductor.endBeat, 1 / 333);
  assert.throws(() => finishMidi([], 32768), /division/i);
});
test('piecewise clock remains continuous and inverts forward positions, seeks and count-in across many markers', () => {
  const s = {
    conductor: parseConductor({
      tempo: [
        { beat: 0, bpm: 120 },
        { beat: 2, bpm: 60 },
        { beat: 5.5, bpm: 240 },
      ],
      meter: [],
    }),
  };
  for (const [beat, seconds] of [
    [-2, -1],
    [0, 0],
    [1.5, 0.75],
    [2, 1],
    [4, 3],
    [5.5, 4.5],
    [9.5, 5.5],
  ]) {
    assert.equal(studioBeatToSeconds(s, beat, 48), seconds);
    assert.equal(studioSecondsToBeat(s, seconds, 48), beat);
  }
  assert.equal(studioBeatToSeconds({}, 6, 90), 4);
  assert.equal(studioSecondsToBeat({}, 4, 90), 6);
});
test('bar positions use notated beat units, begin a new bar at mid-bar meter changes and support nonstandard MIDI notation units', () => {
  const s = {
    conductor: parseConductor({
      tempo: [],
      meter: [
        { beat: 0, numerator: 3, denominator: 4 },
        { beat: 5, numerator: 5, denominator: 8 },
        { beat: 10, numerator: 2, denominator: 4, thirtySecondsPerQuarter: 4 },
      ],
    }),
  };
  for (const [at, bar, beat] of [
    [0, 1, 1],
    [4, 2, 2],
    [5, 3, 1],
    [5.75, 3, 2.5],
    [7.5, 4, 1],
    [10, 5, 1],
    [12, 5, 2],
    [14, 6, 1],
  ]) {
    assert.equal(studioBarBeat(s, at).bar, bar);
    assert.equal(studioBarBeat(s, at).beat, beat);
  }
  assert.deepEqual(
    [0, 5, 5.01, 10].map((end) => studioBarCount(s, end)),
    [0, 2, 3, 4],
  );
  assert.deepEqual(studioBarBeat({}, 7.25), { bar: 2, beat: 4.25, numerator: 4, denominator: 4 });
});
test('validation rejects malformed maps and MIDI metadata; empty legacy arrangements retain project clock', () => {
  for (const tempo of [
    [{ beat: 0.5, bpm: 120 }],
    [
      { beat: 0, bpm: 120 },
      { beat: 0, bpm: 99 },
    ],
    [{ beat: 0, bpm: 1001 }],
    Array.from({ length: 2049 }, (_, beat) => ({ beat, bpm: 120 })),
  ]) {
    assert.throws(() => parseConductor({ tempo, meter: [] }));
  }
  for (const meter of [
    { denominator: 3, numerator: 4 },
    { denominator: 4, numerator: 0 },
    { denominator: 4, numerator: 3, thirtySecondsPerQuarter: 0 },
  ]) {
    assert.throws(() => parseConductor({ tempo: [], meter: [{ beat: 0, ...meter }] }));
  }
  const t = new Track();
  t.meta(0, 0x58, [3, 8, 24, 8]);
  t.event(0, [0x90, 60, 100]);
  assert.throws(() => previewMidiSong(finishMidi([t.finish(16)])), /time signature/);
  const legacy = emptyStudio();
  assert.deepEqual(parseStudio(legacy), legacy);
  assert.equal(legacy.conductor, undefined);
});
test('exact import end survives mixing and renaming; musical edits and a changed arrangement release trim', () => {
  const p = part(500001),
    s = buildStudioSong(p, p.parts, 125).studio;
  const rename = {
    ...s,
    scenes: s.scenes.map((x) => ({ ...x, name: 'Bridge' })),
    tracks: s.tracks.map((t) => ({ ...t, gain: 0.4 })),
  };
  assert.equal(withEditedStudioEnd(s, rename), rename);
  const repeat = { ...s, arrangement: s.arrangement.map((step) => ({ ...step, repeats: 2 })) };
  const revised = withEditedStudioEnd(s, repeat);
  assert.equal(revised.conductor?.endBeat, undefined);
  assert.equal(arrangementEndBeat(revised), 8);
  assert.deepEqual(revised.conductor?.tempo, s.conductor?.tempo);
  const edit = { ...s, tracks: s.tracks.map((t) => ({ ...t, clips: { ...t.clips } })) };
  assert.equal(withEditedStudioEnd(s, edit).conductor?.endBeat, undefined);
});
