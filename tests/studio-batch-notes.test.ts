import test from 'node:test';
import assert from 'node:assert/strict';
import { FACTORY_PRESETS } from '../src/model/presets';
import { collectNotes } from '../src/editor/sequence';
import { emptyPhrase, parsePhrase, type TimedEvent } from '../src/loop/phrase';
import { emptyStudio, newTrack, parseStudio } from '../src/studio/model';
import { batchEditNotes, defaultBatchEdit } from '../src/studio/batchNotes';
import { ArrangementHistory } from '../src/studio/arrangementHistory';
import { emptyTimeline } from '../src/timeline/model';
import { encodeArrangementMidi } from '../src/studio/songMidi';
import { readFile } from './read-midi';

function source() {
  const song = emptyStudio(),
    scene = song.scenes[0];
  scene.bars = 1;
  const pulse = newTrack('synth', 'Pulse', FACTORY_PRESETS[0]),
    lead = newTrack('synth', 'Lead', FACTORY_PRESETS[0]),
    drums = newTrack('drums', 'Kit', FACTORY_PRESETS[0]);
  song.tracks = [pulse, lead, drums];
  song.arrangement = [{ id: 'verse', sceneId: scene.id, repeats: 2 }];
  const key = { source: 'keys', note: 60, id: 'lead' },
    low = { source: 'keys', note: 48, id: 'bass' },
    unison = { source: 'keys', note: 72, id: 'treble' };
  const events: TimedEvent[] = [
    { beat: 0, event: { type: 'noteOn', ...low, velocity: 0.812345 } },
    {
      beat: 0.25,
      variation: { chance: 90, velocity: 12 },
      event: { type: 'noteOn', ...key, velocity: 0.74 },
    },
    { beat: 0.3, event: { type: 'sustain', source: 'keys', value: 1 } },
    { beat: 1, event: { type: 'noteOff', ...key } },
    { beat: 1, event: { type: 'noteOn', ...unison, velocity: 0.4 } },
    { beat: 1.1, event: { type: 'pressure', source: 'keys', note: 60, value: 0.3 } },
    { beat: 1.2, event: { type: 'pressure', source: 'keys', note: 72, value: 0.7 } },
    { beat: 1.4, event: { type: 'noteExpression', ...key, dimension: 'slide', value: 0.6 } },
    { beat: 1.45, event: { type: 'bend', source: 'keys', value: 0.25 } },
    { beat: 1.5, event: { type: 'sustain', source: 'keys', value: 0 } },
    { beat: 1.7, event: { type: 'noteOff', ...unison } },
    { beat: 2, event: { type: 'noteOff', ...low } },
    { beat: 2, event: { type: 'noteOn', ...key, velocity: 0.65 } },
    { beat: 3, event: { type: 'noteOff', ...key } },
  ];
  const phrase = parsePhrase({ ...emptyPhrase(), bars: 1, layers: [{ id: 'layer', events }] });
  pulse.clips[scene.id] = { kind: 'synth', phrase };
  lead.clips[scene.id] = { kind: 'synth', phrase: structuredClone(phrase) };
  drums.clips[scene.id] = { kind: 'drums', beats: 4, hits: [{ beat: 0, note: 36, velocity: 100 }] };
  song.conductor = { tempo: [], meter: [], endBeat: 7.5 };
  return {
    song,
    scene,
    pulse,
    lead,
    drums,
    slots: [pulse, lead].map((t) => ({ trackId: t.id, sceneId: scene.id })),
  };
}

test('a batch changes two source slots once across repeated scenes and preserves sustained expression, untouched notes and mixer automation', () => {
  const { song, scene, pulse, lead, drums, slots } = source();
  const before = JSON.stringify(song);
  const op = {
    ...defaultBatchEdit,
    semitones: 12,
    velocityPercent: 120,
    lowPitch: 60,
    highPitch: 60,
    toBeat: 2,
  };
  const output = batchEditNotes(song, [...slots, slots[1]], op);
  assert.equal(output.matched, 2);
  assert.equal(output.notesChanged, 2);
  assert.equal(output.clipsChanged, 2);
  assert.equal(output.studio.tracks[2], drums);
  assert.equal(output.studio.arrangement, song.arrangement);
  for (const t of [pulse, lead]) {
    const clip = output.studio.tracks.find((row) => row.id === t.id)!.clips[scene.id];
    assert.ok(clip.kind === 'synth');
    const l = clip.phrase.layers[0],
      notes = collectNotes(l);
    assert.deepEqual(
      notes.map((n) => [n.pitch, n.start, n.length]),
      [
        [48, 0, 2],
        [72, 0.25, 0.75],
        [72, 1, 0.7],
        [60, 2, 1],
      ],
    );
    const n = notes[1];
    assert.ok(Math.abs(n.velocity - 0.888) < 1e-9);
    assert.deepEqual(n.variation, { chance: 90, velocity: 12 });
    assert.deepEqual(
      n.expression.map((p) => [p.beat, p.dimension, p.value]),
      [
        [1.1, 'pressure', 0.3],
        [1.4, 'slide', 0.6],
      ],
    );
    assert.deepEqual(
      notes[2].expression.map((p) => [p.beat, p.dimension, p.value]),
      [[1.2, 'pressure', 0.7]],
    );
    assert.equal(notes[3].velocity, 0.65);
    assert.equal(l.events.find((i) => i.event.type === 'bend')!.beat, 1.45);
    assert.deepEqual(parsePhrase(clip.phrase), clip.phrase);
  }
  assert.deepEqual(parseStudio(output.studio).tracks[0].clips, output.studio.tracks[0].clips);
  assert.equal(JSON.stringify(song), before);
  const history = new ArrangementHistory(song, emptyTimeline());
  history.setStudio(output.studio, 'keep-song-length');
  assert.equal(history.getSnapshot().studio.conductor!.endBeat, 7.5);
  assert.equal(history.getSnapshot().past.length, 1);
  history.move('studio', 'undo', 120);
  assert.equal(history.getSnapshot().studio, song);
  history.move('studio', 'redo', 120);
  assert.equal(history.getSnapshot().studio, output.studio);
  // Remove chance for an unambiguous deterministic export of both passes.
  const result = structuredClone(output.studio);
  for (const t of result.tracks)
    for (const c of Object.values(t.clips))
      if (c.kind === 'synth') {
        for (const e of c.phrase.layers[0].events) delete e.variation;
      }
  const midi = readFile(encodeArrangementMidi(result, 120));
  const events = midi.tracks.flat();
  for (const beat of [0.25, 4.25])
    assert.equal(
      events.filter(
        (e) =>
          e.tick / midi.ppq === beat &&
          e.status >> 4 === 9 &&
          e.bytes[0] === 72 &&
          e.bytes[1] === 113,
      ).length,
      2,
    );
});

test('invalid or deleted selected sources reject the whole batch; unchanged operations create no revision', () => {
  const { song, slots, drums, scene } = source(),
    before = JSON.stringify(song);
  const unchanged = batchEditNotes(song, slots, defaultBatchEdit);
  assert.equal(unchanged.studio, song);
  assert.equal(unchanged.notesChanged, 0);
  assert.equal(batchEditNotes(song, slots, { ...defaultBatchEdit, lowPitch: 125 }).studio, song);
  assert.throws(
    () => batchEditNotes(song, slots, { ...defaultBatchEdit, fromBeat: 3, toBeat: 3 }),
    /clip-local/,
  );
  assert.throws(
    () =>
      batchEditNotes(song, [...slots, { trackId: drums.id, sceneId: scene.id }], {
        ...defaultBatchEdit,
        semitones: 1,
      }),
    /melodic/,
  );
  assert.throws(
    () =>
      batchEditNotes(song, [...slots, { trackId: 'removed', sceneId: scene.id }], {
        ...defaultBatchEdit,
        semitones: 1,
      }),
    /removed/,
  );
  const clip = song.tracks[1].clips[scene.id];
  assert.ok(clip.kind === 'synth');
  for (const e of clip.phrase.layers[0].events)
    if ('note' in e.event && e.event.note === 72) e.event.note = 125;
  const current = JSON.stringify(song);
  assert.throws(
    () => batchEditNotes(song, slots, { ...defaultBatchEdit, semitones: 7 }),
    /outside MIDI/,
  );
  assert.equal(JSON.stringify(song), current);
  assert.notEqual(current, before);
});

test('transposing adjacent imported clips sustains a boundary-spanning note without an extra attack', async () => {
  const { phraseFingerprint } = await import('../src/studio/continuity');
  const { song, scene, pulse, slots } = source();
  const nextScene = { ...scene, id: 'part2', name: 'Second phrase' };
  song.scenes = [scene, nextScene];
  song.tracks = [pulse];
  song.arrangement = song.scenes.map((s, i) => ({ id: 'slice' + i, sceneId: s.id, repeats: 1 }));
  const key = { source: 'import', id: 'tied', note: 62 };
  for (const [index, s] of song.scenes.entries()) {
    const p = parsePhrase({
      ...emptyPhrase(),
      bars: 1,
      layers: [
        {
          id: 'source',
          events: [
            { beat: index ? 0 : 2.5, event: { type: 'noteOn', ...key, velocity: 0.61 } },
            { beat: index ? 1.25 : 4, event: { type: 'noteOff', ...key } },
          ],
        },
      ],
    });
    pulse.clips[s.id] = {
      kind: 'synth',
      phrase: p,
      continuity: {
        chain: 'import',
        index,
        seed: index ? 1 : 0,
        tail: index ? 0 : 1,
        releases: [],
        fingerprint: phraseFingerprint(p),
      },
    };
  }
  const result = batchEditNotes(song, [slots[0], { trackId: pulse.id, sceneId: nextScene.id }], {
    ...defaultBatchEdit,
    semitones: 5,
  });
  const score = readFile(encodeArrangementMidi(parseStudio(result.studio), 120));
  const events = score.tracks.flat().filter((e) => e.status >> 4 === 9 || e.status >> 4 === 8);
  assert.deepEqual(
    events.map((e) => [e.tick / score.ppq, e.status >> 4, e.bytes[0]]),
    [
      [2.5, 9, 67],
      [5.25, 8, 67],
    ],
  );
});
