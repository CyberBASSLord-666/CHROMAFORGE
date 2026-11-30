import test from 'node:test';
import assert from 'node:assert/strict';
import { SceneCapture, appendSceneTake, type SceneTake } from '../src/studio/sceneCapture';
import { arrangementEndBeat, studioBeatToSeconds } from '../src/studio/conductor';
import { emptyStudio, parseStudio, newTrack } from '../src/studio/model';
import { FACTORY_PRESETS } from '../src/model/presets';
import { readMidi } from '../src/composer/midiImport';
import { encodeArrangementMidi } from '../src/studio/songMidi';

function makeStudio() {
  const s = emptyStudio();
  s.scenes = [
    { id: 'a', name: 'A', bars: 2 },
    { id: 'b', name: 'B', bars: 1 },
  ];
  const track = newTrack('drums', 'Kit', FACTORY_PRESETS[0]);
  for (const [scene, note] of [
    ['a', 36],
    ['b', 38],
  ] as const)
    track.clips[scene] = {
      kind: 'drums',
      beats: scene === 'a' ? 8 : 4,
      hits: [{ beat: 0, note, velocity: 97 }],
    };
  s.tracks = [track];
  return s;
}
const performance: SceneTake = {
  launches: [
    { beat: 0, sceneId: 'a' },
    { beat: 4, sceneId: 'a' },
    { beat: 8, sceneId: 'b' },
  ],
  tempo: [
    { beat: 0, bpm: 120 },
    { beat: 12, bpm: 240 },
  ],
  end: 17.25,
};
test('audible scene launches and tempo survive with zero relative origin, filtering future lookahead and cancelled takes', () => {
  const capture = new SceneCapture();
  let changes = 0;
  const off = capture.subscribe(() => changes++);
  capture.arm();
  capture.launched('old', 9, 120);
  capture.launched('a', 9, 120);
  capture.tempo(10, 100);
  capture.tempo(10, 96);
  capture.launched('future', 13, 96);
  capture.tempo(15, 70);
  capture.stop(12.25);
  assert.deepEqual(capture.getSnapshot().take, {
    launches: [{ beat: 0, sceneId: 'a' }],
    tempo: [
      { beat: 0, bpm: 120 },
      { beat: 1, bpm: 96 },
    ],
    end: 3.25,
  });
  assert.equal(capture.getSnapshot().mode, 'review');
  assert.throws(() => capture.arm());
  off();
  let before = changes;
  capture.discard();
  assert.equal(changes, before);
  capture.arm();
  capture.launched('a', 0, 120);
  capture.stop(-0.01);
  assert.equal(capture.getSnapshot().mode, 'idle');
  capture.arm();
  capture.stop(2);
  assert.equal(capture.getSnapshot().take, undefined);
});
test('superseding a future whole-scene launch preserves unaffected tracks, including empty-slot stops', () => {
  const studio = makeStudio();
  const first = studio.tracks[0];
  studio.tracks.push({ ...structuredClone(first), id: 'answer', clips: { a: structuredClone(first.clips.a) } });
  const capture = new SceneCapture();
  capture.arm(); capture.launched('a', 0, 120); capture.launched('b', 4, 120);
  capture.supersede(3.5, first.id, studio.tracks);
  capture.launched('a', 3.5, 120, first.id, false, 3.5);
  capture.stop(5);
  const take = capture.getSnapshot().take!;
  assert.deepEqual(take.launches.map(p => [p.beat, p.trackId, p.sceneId, !!p.stop]),
    [[0, undefined, 'a', false], [3.5, first.id, 'a', false], [4, 'answer', 'b', true]]);
  const song = appendSceneTake(studio, take, 120);
  assert.doesNotThrow(() => parseStudio(song));
  assert.equal(song.tracks[1].regions!.at(-1)!.lengthBeats, 4);
  assert.equal(song.tracks[0].regions!.at(-1)!.offsetBeats, 3.5);
});
test('capture keeps explicit relaunches, compresses natural repeats, preserves sub-beat stop and yields matching MIDI onsets', () => {
  const s = makeStudio(),
    next = appendSceneTake(s, performance, 120);
  assert.deepEqual(s.arrangement, []);
  assert.equal(next.tracks, s.tracks);
  assert.equal(next.scenes, s.scenes);
  assert.deepEqual(
    next.arrangement.map(({ sceneId, repeats, beats, launch }) => [
      sceneId,
      repeats,
      beats,
      launch,
    ]),
    [
      ['a', 1, 4, 'restart'],
      ['a', 1, 4, 'restart'],
      ['b', 2, undefined, 'restart'],
      ['b', 1, 1.25, 'continue'],
    ],
  );
  assert.equal(arrangementEndBeat(next), 17.25);
  assert.equal(studioBeatToSeconds(next, 17.25, 120), 6 + 5.25 / 4);
  assert.deepEqual(parseStudio(JSON.parse(JSON.stringify(next))), next);
  const midi = readMidi(encodeArrangementMidi(next, 120));
  assert.deepEqual(
    midi.parts
      .flatMap((p) => p.messages)
      .filter((m) => m.kind === 9 && m.b > 0)
      .map((m) => [m.beat, m.a, m.b]),
    [
      [0, 36, 97],
      [4, 36, 97],
      [8, 38, 97],
      [12, 38, 97],
      [16, 38, 97],
    ],
  );
  assert.equal(midi.beats, 17.25);
});
test('appending beyond imported partial end preserves prior audible events, section ID, conductor and immutable undo snapshot', () => {
  const s = makeStudio();
  s.arrangement = [{ id: 'original', sceneId: 'a', repeats: 2 }];
  s.conductor = {
    endBeat: 10.5,
    sourcePpq: 96,
    tempo: [
      { beat: 0, bpm: 96 },
      { beat: 12, bpm: 130 },
    ],
    meter: [
      { beat: 0, numerator: 4, denominator: 4 },
      { beat: 12, numerator: 3, denominator: 4 },
    ],
  };
  const before = JSON.stringify(s),
    next = appendSceneTake(s, performance, 120);
  assert.equal(JSON.stringify(s), before);
  assert.equal(next.arrangement[0].id, 'original');
  assert.equal(next.arrangement[0].repeats, 1);
  assert.equal(next.arrangement[1].beats, 2.5);
  assert.deepEqual(next.conductor?.tempo, [
    { beat: 0, bpm: 96 },
    { beat: 10.5, bpm: 120 },
    { beat: 22.5, bpm: 240 },
    { beat: 29.25, bpm: 130 },
  ]);
  assert.equal(next.conductor?.meter[1].beat, 29.25);
  assert.equal(next.conductor?.sourcePpq, 96);
  assert.equal(arrangementEndBeat(next), 27.75);
  assert.deepEqual(parseStudio(next), next);
});
test('invalid capture or excessive sections fail atomically; relative duration and launch mode are validated on project import', () => {
  const s = makeStudio();
  s.arrangement = Array.from({ length: 64 }, (_, i) => ({ id: 'n' + i, sceneId: 'b', repeats: 1 }));
  assert.throws(() => appendSceneTake(s, performance, 120), /64-section/);
  assert.equal(s.arrangement.length, 64);
  for (const bad of [{ beats: NaN }, { beats: -1 }, { beats: 33 }, { launch: 'auto' }])
    assert.throws(() => parseStudio({ ...s, arrangement: [{ ...s.arrangement[0], ...bad }] }));
  const empty = makeStudio();
  assert.throws(
    () => appendSceneTake(empty, { ...performance, launches: [{ beat: 0, sceneId: 'gone' }] }, 120),
    /no longer exists/,
  );
  assert.throws(() => appendSceneTake(empty, { ...performance, end: NaN }, 120));
});

test('a 65th launch keeps the bounded performance prefix for review and never includes an unheard launch', () => {
  const capture = new SceneCapture();
  capture.arm();
  for (let i = 0; i < 65; i++) capture.launched('b', i * 4, 120);
  assert.equal(capture.getSnapshot().mode, 'recording');
  assert.match(capture.getSnapshot().message!, /64/);
  capture.stop(258);
  assert.equal(capture.getSnapshot().take!.end, 256);
  assert.equal(capture.getSnapshot().take!.launches.length, 64);
  const next = appendSceneTake(makeStudio(), capture.getSnapshot().take!, 120);
  assert.equal(next.arrangement.length, 64);
});
test('capturing a four-beat Session after an irregular-meter song retains the previous meter before the append', () => {
  const s = makeStudio();
  s.arrangement = [{ id: 'old', sceneId: 'a', repeats: 1 }];
  s.conductor = { tempo: [], meter: [{ beat: 0, numerator: 7, denominator: 8 }] };
  const next = appendSceneTake(s, performance, 120);
  assert.deepEqual(next.conductor?.meter, [
    { beat: 0, numerator: 7, denominator: 8 },
    { beat: 8, numerator: 4, denominator: 4 },
  ]);
});

test('a captured stop inside the final hit ends its MIDI gate at the recorded boundary', () => {
  const studio = makeStudio();
  studio.tracks[0].clips.a = {
    kind: 'drums',
    beats: 8,
    hits: [{ beat: 0, note: 36, velocity: 80, duration: 6 }],
  };
  const cut = appendSceneTake(
    studio,
    { launches: [{ beat: 0, sceneId: 'a' }], tempo: [{ beat: 0, bpm: 120 }], end: 0.125 },
    120,
  );
  const midi = readMidi(encodeArrangementMidi(cut, 120));
  assert.equal(midi.beats, 0.125);
  assert.deepEqual(
    midi.parts
      .flatMap((p) => p.messages)
      .filter((m) => m.kind === 8)
      .map((m) => [m.a, m.beat]),
    [[36, 0.125]],
  );
});
test('sub-tick capture exports the minimum one-tick MIDI note without a negative timestamp', () => {
  const studio = makeStudio(),
    track = newTrack('synth', 'Held key', FACTORY_PRESETS[0]);
  track.clips.a = {
    kind: 'synth',
    phrase: {
      bars: 1,
      bpm: 120,
      quantize: 'off',
      countIn: false,
      metronome: false,
      layers: [
        {
          id: 'one',
          events: [
            {
              beat: 0,
              event: { type: 'noteOn', id: 'key', source: 'keys', note: 60, velocity: 0.8 },
            },
            { beat: 1, event: { type: 'noteOff', id: 'key', source: 'keys', note: 60 } },
          ],
        },
      ],
    },
  };
  studio.tracks = [track];
  studio.arrangement = [
    { id: 'short', sceneId: 'a', repeats: 1, beats: 0.00004, launch: 'restart' },
  ];
  const midi = readMidi(encodeArrangementMidi(studio, 120));
  const notes = midi.parts.flatMap((p) => p.messages).filter((m) => m.kind === 9 || m.kind === 8);
  assert.deepEqual(
    notes.map((m) => [m.kind, m.a, m.beat]),
    [
      [9, 60, 0],
      [8, 60, 1 / midi.ppq],
    ],
  );
});

test('a coarse source MIDI grid expands by an integer multiple for captured fractional stops', () => {
  const s = makeStudio();
  s.conductor = { tempo: [], meter: [], sourcePpq: 24 };
  const next = appendSceneTake(
    s,
    { launches: [{ sceneId: 'a', beat: 0 }], tempo: [{ beat: 0, bpm: 120 }], end: 0.126 },
    120,
  );
  const midi = readMidi(encodeArrangementMidi(next, 120));
  assert.equal(midi.ppq % 24, 0);
  assert.ok(midi.ppq >= 960);
  assert.ok(Math.abs(midi.beats - 0.126) <= 0.5 / midi.ppq);
});

test('independent slot take keeps untouched tracks running across stops, same-cell retriggers and whole-scene overrides', () => {
  const studio = makeStudio();
  const drums = studio.tracks[0];
  drums.id = 'kit';
  const keys = newTrack('synth', 'Keys', FACTORY_PRESETS[0]);
  keys.id = 'keys';
  const layer = {
    id: 'keys',
    events: [
      { beat: 0, event: { type: 'sustain' as const, source: 'keys', value: 1 } },
      {
        beat: 0,
        event: { type: 'noteOn' as const, id: 'long', source: 'keys', note: 60, velocity: 0.8 },
      },
      { beat: 7, event: { type: 'noteOff' as const, id: 'long', source: 'keys', note: 60 } },
      { beat: 7.5, event: { type: 'sustain' as const, source: 'keys', value: 0 } },
    ],
  };
  keys.clips.a = {
    kind: 'synth',
    phrase: {
      bars: 2,
      bpm: 120,
      quantize: 'off',
      countIn: false,
      metronome: false,
      layers: [layer],
    },
  };
  studio.tracks.push(keys);
  const capture = new SceneCapture();
  capture.arm();
  capture.launched('a', 0, 120, 'keys');
  capture.launched('a', 4, 120, 'kit');
  capture.launched('b', 4, 120, 'kit'); // last choice for this track wins
  capture.launched('a', 4, 120, 'keys', true);
  capture.launched('b', 8, 120, 'kit'); // an explicit restart, even when the cell is unchanged
  capture.launched('a', 12, 120, 'keys');
  capture.launched('b', 12, 120); // all earlier slot actions on the same boundary are superseded
  capture.launched('a', 12, 120, 'keys'); // this explicit override survives the scene launch
  capture.launched('a', 16, 120, 'kit', true);
  capture.launched('a', 24, 120, 'kit'); // inaudible lookahead at Stop
  capture.stop(17.5);
  const take = capture.getSnapshot().take!;
  const next = appendSceneTake(studio, take, 120);
  const placements = (id: string) =>
    next.tracks
      .find((t) => t.id === id)!
      .regions!.map((r) => [r.sceneId, r.startBeat, r.lengthBeats, r.restart]);
  assert.deepEqual(placements('keys'), [
    ['a', 0, 4, true],
    ['a', 12, 5.5, true],
  ]);
  assert.deepEqual(placements('kit'), [
    ['b', 4, 4, true],
    ['b', 8, 4, true],
    ['b', 12, 4, true],
  ]);
  assert.equal(next.tracks[1].clips, keys.clips);
  assert.equal(studio.tracks[0].regions, undefined);
  assert.deepEqual(parseStudio(next), next);
  const midi = readMidi(encodeArrangementMidi(next, 120));
  const events = midi.parts.flatMap((p) => p.messages);
  assert.deepEqual(
    events.filter((m) => m.kind === 8 && m.a === 60).map((m) => m.beat),
    [4, 17.5],
  );
  assert.deepEqual(
    events.filter((m) => m.kind === 11 && m.a === 64 && m.b === 0).map((m) => m.beat),
    [4, 17.5],
  );
  assert.deepEqual(
    events.filter((m) => m.kind === 9 && m.a === 38).map((m) => m.beat),
    [4, 8, 12],
  );
  assert.equal(arrangementEndBeat(next), 17.5);
});

test('slot capture preserves existing placements, a trimmed source phase, silent take tail and tempo changes', () => {
  const s = makeStudio(),
    t = s.tracks[0];
  t.regions = [{ id: 'hidden-tail', sceneId: 'a', startBeat: 0, lengthBeats: 16 }];
  s.conductor = { endBeat: 10, tempo: [{ beat: 0, bpm: 120 }], meter: [] };
  s.arrangement = [{ id: 'old', sceneId: 'a', repeats: 2 }];
  const result = appendSceneTake(
    s,
    {
      launches: [
        { beat: 0, trackId: t.id, sceneId: 'b' },
        { beat: 1, trackId: t.id, sceneId: 'b', stop: true },
      ],
      tempo: [
        { beat: 0, bpm: 90 },
        { beat: 2, bpm: 100 },
      ],
      end: 4.125,
    },
    120,
  );
  assert.deepEqual(
    result.tracks[0].regions!.map((r) => [r.sceneId, r.startBeat, r.lengthBeats, r.offsetBeats]),
    [
      ['a', 0, 10, undefined],
      ['b', 10, 1, undefined],
      ['a', 14.125, 6, 2],
    ],
  );
  assert.equal(arrangementEndBeat(result), 14.125);
  assert.equal(result.conductor?.tempo.at(-1)?.beat, 12);
  assert.deepEqual(parseStudio(result), result);
});
