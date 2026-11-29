import test from 'node:test';
import assert from 'node:assert/strict';
import { FACTORY_PRESETS } from '../src/model/presets';
import { emptyPhrase } from '../src/loop/phrase';
import { arrangementEndBeat, studioBeatToSeconds } from '../src/studio/conductor';
import { regionsForTrack } from '../src/studio/linearRegions';
import { mixValueAt, scheduleMixLane, type MixPoint } from '../src/studio/mixAutomation';
import { emptyStudio, newTrack, parseStudio } from '../src/studio/model';
import { appendSongScene, editStudioSongTime } from '../src/studio/songTime';
import { encodeArrangementMidi } from '../src/studio/songMidi';
import { ArrangementClock } from '../src/studio/tempoClock';
import { readFile } from './read-midi';

function fixture() {
  const s = emptyStudio();
  const scene = s.scenes[0];
  scene.bars = 1;
  const track = newTrack('synth', 'Held lead', FACTORY_PRESETS[0]);
  const key = { source: 'test', id: 'finger', note: 60 };
  track.clips[scene.id] = {
    kind: 'synth',
    phrase: {
      ...emptyPhrase(),
      bars: 1,
      layers: [
        {
          id: 'performance',
          events: [
            { beat: 0, event: { type: 'noteOn', ...key, velocity: 0.8 } },
            {
              beat: 0.75,
              event: { type: 'noteExpression', ...key, dimension: 'pitch', value: 0.5 },
            },
            { beat: 3.5, event: { type: 'noteOff', ...key } },
          ],
        },
      ],
    },
  };
  s.tracks = [track];
  s.arrangement = [{ id: 'verse', sceneId: scene.id, repeats: 2 }];
  s.conductor = {
    tempo: [
      { beat: 0, bpm: 120 },
      { beat: 1, bpm: 80 },
      { beat: 4, bpm: 96 },
    ],
    meter: [
      { beat: 0, numerator: 4, denominator: 4 },
      { beat: 1, numerator: 3, denominator: 4 },
      { beat: 4, numerator: 5, denominator: 8 },
    ],
  };
  s.locators = [
    { id: 'down', name: 'Down', beat: 0 },
    { id: 'cue', name: 'Cue', beat: 1 },
    { id: 'return', name: 'Return', beat: 4 },
  ];
  s.automation = [
    {
      target: 'gain',
      trackId: track.id,
      points: [
        { beat: 0, value: 0, curve: 'linear' },
        { beat: 5, value: 1, curve: 'hold' },
        { beat: 8, value: 0.5, curve: 'linear' },
      ],
    },
  ];
  return s;
}

test('fractional song cuts preserve source phase, audible boundaries, cues, meter, tempo and both sides of a mixer splice', () => {
  const s = fixture(),
    source = s.tracks[0].clips;
  const result = editStudioSongTime(s, 'delete', 1.25, 3.75);
  assert.equal(result.tracks[0].clips, source);
  assert.equal(arrangementEndBeat(result), 5.5);
  const regions = regionsForTrack(result, result.tracks[0]);
  assert.deepEqual(
    regions.map((r) => [r.startBeat, r.lengthBeats, r.offsetBeats ?? 0]),
    [
      [0, 1.25, 0],
      [1.25, 0.25, 3.75],
      [1.5, 4, 0],
    ],
  );
  assert.deepEqual(
    result.locators?.map((p) => p.beat),
    [0, 1, 1.5],
  );
  assert.deepEqual(
    result.conductor?.tempo.map((p) => [p.beat, p.bpm]),
    [
      [0, 120],
      [1, 80],
      [1.5, 96],
    ],
  );
  assert.deepEqual(
    result.conductor?.meter.map((p) => [p.beat, p.numerator]),
    [
      [0, 4],
      [1, 3],
      [1.5, 5],
    ],
  );
  const points = result.automation![0].points;
  const at = (beat: number) => mixValueAt(points, beat, 0);
  assert.equal(at(1), 0.2);
  assert.equal(at(1.25), 0.75);
  assert.equal(points.find((p) => p.beat === 1.25)?.incomingValue, 0.25);
  assert.equal(at(2), 0.9);
  const restored = parseStudio(JSON.parse(JSON.stringify(result)));
  assert.deepEqual(restored.automation, result.automation);
  const calls: unknown[][] = [];
  const param = {
    cancelAndHoldAtTime() {},
    setValueAtTime: (v: number, t: number) => calls.push(['set', v, t]),
    linearRampToValueAtTime: (v: number, t: number) => calls.push(['ramp', v, t]),
  };
  scheduleMixLane(
    param as unknown as AudioParam,
    result.automation![0],
    0,
    0,
    3,
    new ArrangementClock([{ beat: 0, bpm: 60 }]),
    (b) => b,
  );
  assert.deepEqual(calls.slice(1, 3), [
    ['ramp', 0.25, 1.25],
    ['set', 0.75, 1.25],
  ]);
  assert.equal(s.tracks[0].regions, undefined);
});

test('insert silence at a tempo change freezes the previous tempo and ramp, shifts regions, and restarts a sustained MIDI note cleanly', () => {
  const s = fixture(),
    result = editStudioSongTime(s, 'insert', 1, 2.5);
  assert.equal(arrangementEndBeat(result), 9.5);
  assert.equal(studioBeatToSeconds(result, 2.5, 120) - studioBeatToSeconds(result, 1, 120), 0.75);
  const points = result.automation![0].points;
  assert.equal(mixValueAt(points, 1.7, 0), 0.2);
  assert.equal(mixValueAt(points, 3.5, 0), 0.4);
  const midi = readFile(encodeArrangementMidi(result, 120));
  const notes = midi.tracks.flat().filter((e) => e.status >> 4 === 8 || e.status >> 4 === 9);
  const tones = notes.map((e) => [
    e.tick / midi.ppq,
    e.status >> 4 === 9 && e.bytes[1] > 0 ? 'attack' : 'release',
  ]);
  assert.deepEqual(tones, [
    [0, 'attack'],
    [1, 'release'],
    [2.5, 'attack'],
    [5, 'release'],
    [5.5, 'attack'],
    [9, 'release'],
  ]);
  const regs = regionsForTrack(result, result.tracks[0]);
  assert.equal(regs[0].lengthBeats, 1);
  assert.equal(regs[1].startBeat, 2.5);
  assert.equal(regs[1].offsetBeats, 1);
  assert.ok(result.scenes.some((x) => x.name === 'Arrangement rest'));
});

test('duplicating a mixed range splices half-open source slices, unique locators, complete conductor maps and exact mixer ramps', () => {
  const s = fixture(),
    result = editStudioSongTime(s, 'duplicate', 0.5, 4);
  assert.equal(arrangementEndBeat(result), 11.5);
  const original = s.automation![0],
    edited = result.automation![0];
  for (const [actual, expected] of [
    [0.2, 0.2],
    [3.99, 3.99],
    [4, 0.5],
    [5, 1.5],
    [7.499, 3.999],
    [7.5, 4],
    [8.25, 4.75],
  ]) {
    assert.ok(
      Math.abs(mixValueAt(edited.points, actual, 0) - mixValueAt(original.points, expected, 0)) <
        1e-9,
    );
  }
  assert.deepEqual(
    result.locators!.map((l) => [l.name, l.beat]),
    [
      ['Down', 0],
      ['Cue', 1],
      ['Cue', 4.5],
      ['Return', 7.5],
    ],
  );
  assert.equal(new Set(result.locators!.map((l) => l.id)).size, 4);
  assert.deepEqual(
    result.conductor!.tempo.map((p) => [p.beat, p.bpm]),
    [
      [0, 120],
      [1, 80],
      [4, 120],
      [4.5, 80],
      [7.5, 96],
    ],
  );
  assert.equal(result.conductor!.meter.at(-1)!.beat, 7.5);
  assert.deepEqual(parseStudio(result).arrangement, result.arrangement);
});

test('a selection extending beyond an imported MIDI ending remains silent after duplication and deletion', () => {
  const s = fixture();
  s.conductor!.endBeat = 2;
  const edited = editStudioSongTime(s, 'duplicate', 1, 5);
  assert.equal(arrangementEndBeat(edited), 9);
  const audible = regionsForTrack(edited, edited.tracks[0]).filter((r) => r.startBeat < 9);
  assert.deepEqual(
    audible.map((r) => [r.startBeat, r.lengthBeats, r.offsetBeats ?? 0]),
    [
      [0, 2, 0],
      [5, 1, 1],
    ],
  );
  const cleared = editStudioSongTime(s, 'delete', 0, 2);
  assert.equal(arrangementEndBeat(parseStudio(cleared)), 0);
  assert.ok(cleared.tracks[0].clips[s.scenes[0].id]);
  assert.equal(arrangementEndBeat(editStudioSongTime(emptyStudio(), 'delete', 2, 7)), 0);
});

test('range and capacity failures never partially edit the input', () => {
  const s = fixture(),
    original = JSON.stringify(s);
  for (const [a, b] of [
    [-1, 2],
    [2, 2],
    [3, 2],
    [NaN, 1],
    [1, Infinity],
    [1, 50000],
  ])
    assert.throws(() => editStudioSongTime(s, 'delete', a, b));
  assert.equal(JSON.stringify(s), original);
  const tooMany = {
    ...s,
    locators: Array.from({ length: 512 }, (_, i) => ({ id: 'q' + i, name: 'Cue', beat: 1 })),
  };
  assert.throws(() => editStudioSongTime(tooMany, 'duplicate', 0, 2), /512/);
  assert.equal(tooMany.locators.length, 512);
});

test('the mixer curve agrees with the old score on both sides of every edit, including a copied manual lead-in', () => {
  const studio = emptyStudio(),
    base = studio.masterGain;
  for (const first of [0, 1, 2])
    for (const curve of ['linear', 'hold'] as const) {
      const points: MixPoint[] = [
        { beat: first, value: 0.4, curve },
        { beat: 3, value: 0.9, incomingValue: 0.37, curve: 'hold' },
        { beat: 4, value: 0.25, curve: 'linear' },
        { beat: 5, value: 0.7, curve: 'hold' },
      ];
      studio.automation = [{ points, target: 'masterGain' }];
      for (const start of [0, 0.5, 1, 2, 3, 3.5, 5])
        for (const end of [1, 2, 3, 4, 5.5]) {
          if (end <= start) continue;
          for (const op of ['insert', 'delete', 'duplicate'] as const) {
            const edited = editStudioSongTime(studio, op, start, end).automation![0].points;
            const length = end - start;
            for (let beat = 0; beat < 8; beat += 0.125) {
              let source = beat;
              if (op === 'delete' && beat >= start) source += length;
              if (op === 'duplicate' && beat >= end) source -= length;
              if (op === 'insert' && beat >= start)
                source = beat < end ? start - 1e-9 : beat - length;
              assert.ok(
                Math.abs(mixValueAt(points, source, base) - mixValueAt(edited, beat, base)) < 1e-8,
                op + ' ' + start + ' to ' + end + ' at ' + beat,
              );
            }
          }
        }
    }
});

test('a normal scene append reaches independently placed tracks after a time edit and leaves mixer/conductor automation in place', () => {
  const studio = editStudioSongTime(fixture(), 'insert', 1, 1.5);
  const end = arrangementEndBeat(studio);
  assert.ok(studio.tracks[0].regions);
  const next = appendSongScene(studio, studio.scenes[0]);
  assert.equal(arrangementEndBeat(next), end + 4);
  const added = regionsForTrack(next, next.tracks[0]).at(-1)!;
  assert.deepEqual(
    [added.sceneId, added.startBeat, added.lengthBeats],
    [studio.scenes[0].id, end, 4],
  );
  assert.equal(next.automation, studio.automation);
  assert.deepEqual(next.conductor, studio.conductor);
  assert.equal(
    studio.tracks[0].regions?.some((r) => r.startBeat === end),
    false,
  );
});

test('appending a scene to a trimmed independent lane inserts the scene before the hidden source tail', () => {
  const studio = fixture();
  studio.tracks[0].regions = regionsForTrack(studio, studio.tracks[0]);
  studio.conductor!.endBeat = 2;
  const next = appendSongScene(studio, studio.scenes[0]);
  assert.equal(arrangementEndBeat(next), 6);
  const all = regionsForTrack(next, next.tracks[0]);
  assert.deepEqual(
    all.map((r) => [r.startBeat, r.lengthBeats]),
    [
      [0, 2],
      [2, 4],
      [6, 2],
      [8, 4],
    ],
  );
  assert.equal(parseStudio(next).conductor!.endBeat, 6);
});

test('notes spanning the loop wrap retain their playing tail on both sides of an inserted silence and in MIDI export', () => {
  const studio = fixture(),
    track = studio.tracks[0],
    scene = studio.scenes[0],
    clip = track.clips[scene.id];
  if (clip.kind !== 'synth') throw Error('Expected a melodic source.');
  clip.phrase.layers[0].events = [
    { beat: 3.5, event: { type: 'noteOn', id: 'wrap', source: 'keys', note: 72, velocity: 0.8 } },
    {
      beat: 3.75,
      event: {
        type: 'noteExpression',
        dimension: 'pitch',
        value: 1,
        source: 'keys',
        id: 'wrap',
        note: 72,
      },
    },
    { beat: 4.75, event: { type: 'noteOff', source: 'keys', id: 'wrap', note: 72 } },
  ];
  for (const independent of [false, true]) {
    if (independent)
      track.regions = [{ id: 'loop', sceneId: scene.id, startBeat: 0, lengthBeats: 8 }];
    const edited = editStudioSongTime(studio, 'insert', 4.25, 5.25);
    const resume = edited.tracks[0].regions!.find((r) => r.startBeat === 5.25)!;
    assert.equal(resume.priorCycle, true);
    assert.equal(resume.offsetBeats, 0.25);
    const file = readFile(encodeArrangementMidi(parseStudio(edited), 120));
    const notes = file.tracks
      .flat()
      .filter((e) => e.bytes[0] === 72 && (e.status >> 4 === 8 || e.status >> 4 === 9));
    const actions = notes.map((e) => [
      e.tick / file.ppq,
      e.status >> 4 === 9 && e.bytes[1] > 0 ? 'on' : 'off',
    ]);
    assert.deepEqual(actions.slice(0, 4), [
      [3.5, 'on'],
      [4.25, 'off'],
      [5.25, 'on'],
      [5.75, 'off'],
    ]);
  }
});
