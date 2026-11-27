import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { emptyPhrase, parsePhrase, type Phrase, type TimedEvent } from '../src/loop/phrase';
import { phraseUsesVariation, rulesForLayer, variedEvent } from '../src/loop/noteVariation';
import { encodeMidiFile } from '../src/loop/midiFile';
import { encodeArrangementMidi } from '../src/studio/songMidi';
import { emptyStudio, newTrack } from '../src/studio/model';
import { FACTORY_PRESETS } from '../src/model/presets';
import { makeProject, parseProject } from '../src/model/project';
import { defaultMidiSettings } from '../src/midi/settings';
import { PhraseLooper } from '../src/loop/PhraseLooper';
import { collectNotes, updateNotes, createNote } from '../src/editor/sequence';
import { readFile } from './read-midi';

const phraseWith = (seed = 401, pass = 9, evolve = false): Phrase => {
  const p = emptyPhrase();
  p.bars = 1;
  const events: TimedEvent[] = [];
  for (let i = 0; i < 12; i++) {
    const note = 51 + i,
      id = 'key' + i,
      source = 'prob',
      beat = 0.25 * i;
    events.push(
      {
        beat,
        event: { type: 'noteOn', id, source, note, velocity: 64 / 127 },
        variation: { chance: i === 0 ? 100 : i === 11 ? 0 : 58, velocity: 25 },
      },
      { beat: beat + 0.13, event: { type: 'noteOff', id, source, note } },
    );
  }
  p.layers = [{ id: 'trial', variation: { seed, pass, evolve }, events }];
  return p;
};
function recorded(p: Phrase, cycles: number) {
  let t = 0;
  const result: { on: boolean; beat: number; note: number; velocity: number }[] = [];
  const loop = new PhraseLooper({
    now: () => t,
    ready: () => true,
    release() {},
    click() {},
    emit(event, at) {
      if (at >= cycles * 2 - 1e-7) return;
      if (event.type === 'noteOn' || event.type === 'noteOff')
        result.push({
          on: event.type === 'noteOn',
          beat: Math.round(at * 2 * 960) / 960,
          note: event.note,
          velocity: event.type === 'noteOn' ? Math.round(event.velocity * 127) : 0,
        });
    },
  });
  try {
    loop.load(p);
    loop.play();
    for (t = 0; t < cycles * 2; t += 0.02) loop.tick();
    return result;
  } finally {
    loop.dispose();
  }
}
function decoded(data: Uint8Array) {
  const midi = readFile(data);
  return midi.tracks
    .flat()
    .filter((m) => m.status >> 4 === 9 || m.status >> 4 === 8)
    .map((m) => ({
      on: m.status >> 4 === 9,
      beat: Math.round((m.tick / midi.ppq) * 960) / 960,
      note: m.bytes[0],
      velocity: m.status >> 4 === 9 ? m.bytes[1] : 0,
    }))
    .sort((a, b) => a.beat - b.beat);
}
function song(p: Phrase, repeats: number) {
  const s = emptyStudio();
  s.scenes[0].bars = 1;
  const track = newTrack('synth', 'Chance', FACTORY_PRESETS[0]);
  track.clips[s.scenes[0].id] = { kind: 'synth', phrase: p };
  s.tracks = [track];
  s.arrangement = [{ id: 'one', sceneId: s.scenes[0].id, repeats }];
  return s;
}
test('transport, single-pass MIDI and arrangement MIDI repeat the same seeded attacks, velocities and releases', () => {
  for (const evolve of [true, false]) {
    const p = phraseWith(401, 9, evolve),
      single = decoded(encodeMidiFile(p)),
      live = recorded(p, 3);
    assert.deepEqual(
      single,
      live.filter((i) => i.beat < 4),
    );
    assert.deepEqual(decoded(encodeArrangementMidi(song(p, 3), 120)), live);
    assert.deepEqual(
      Buffer.from(encodeMidiFile(p)),
      Buffer.from(encodeMidiFile(parsePhrase(JSON.parse(JSON.stringify(p))))),
    );
    const cycle = (n: number) =>
      live
        .filter((e) => e.on && e.beat >= 4 * n && e.beat < 4 * (n + 1))
        .map((e) => [e.note, e.velocity]);
    if (evolve) assert.notDeepEqual(cycle(0), cycle(1));
    else assert.deepEqual(cycle(0), cycle(1));
    assert.ok(cycle(0).length > 1 && cycle(0).length < 11);
  }
  const old = decoded(encodeMidiFile(phraseWith())),
    nextSeed = decoded(encodeMidiFile(phraseWith(402))),
    nextPass = decoded(encodeMidiFile(phraseWith(401, 10)));
  assert.notDeepEqual(old, nextSeed);
  assert.notDeepEqual(old, nextPass);
});
test('paired overlapping and recycled note IDs, pedal edges and release tails survive filtering across the boundary', () => {
  const p = emptyPhrase();
  p.bars = 1;
  const edge = (
    at: number,
    on: boolean,
    id: string,
    note: number,
    chance?: number,
  ): TimedEvent => ({
    beat: at,
    event: on
      ? { type: 'noteOn', source: 's', id, note, velocity: 0.4 }
      : { type: 'noteOff', source: 's', id, note },
    ...(chance === undefined ? {} : { variation: { chance, velocity: 0 } }),
  });
  p.layers = [
    {
      id: 'take',
      events: [
        edge(0, true, 'a', 60, 0),
        edge(0.25, true, 'b', 60, 100),
        { beat: 0.3, event: { type: 'sustain', source: 's', value: 1 } },
        edge(0.5, false, 'a', 60),
        edge(3.8, true, 'a', 60, 100),
        edge(4.2, false, 'b', 60),
        edge(4.5, false, 'a', 60),
        { beat: 4.6, event: { type: 'sustain', source: 's', value: 0 } },
      ],
    },
  ];
  const l = parsePhrase(p).layers[0],
    rules = rulesForLayer(l);
  const output = l.events.filter((row) => variedEvent(row.event, rules?.get(row), 0));
  assert.deepEqual(
    output.map((row) => row.beat),
    [0.25, 0.3, 3.8, 4.2, 4.5, 4.6],
  );
  const mids = readFile(encodeMidiFile(p)).tracks.flat();
  assert.equal(mids.filter((m) => m.status >> 4 === 9).length, 2);
  assert.equal(mids.filter((m) => m.status >> 4 === 8).length, 2);
  assert.ok(
    mids.some(
      (m) => m.status >> 4 === 11 && m.bytes[0] === 64 && m.bytes[1] === 0 && m.tick > 4 * 480,
    ),
  );
  const zero = phraseWith();
  for (const row of zero.layers[0].events) if (row.variation) row.variation.chance = 0;
  assert.deepEqual(decoded(encodeMidiFile(zero)), []);
  assert.deepEqual(decoded(encodeArrangementMidi(song(zero, 1), 120)), []);
});
test('old phrases retain exact events, invalid metadata is rejected, and editing/duplication preserves the note settings', () => {
  const p = phraseWith(),
    layer = p.layers[0],
    item = layer.events[0],
    notes = collectNotes(layer);
  assert.deepEqual(
    updateNotes(layer, [notes[0]], (n) => ({ ...n, pitch: n.pitch + 1 }), 4).events[0].variation,
    item.variation,
  );
  const copy = createNote(layer, { ...notes[0], start: 3 }, 4);
  assert.deepEqual(copy.layer.events.at(-2)?.variation, item.variation);
  for (const settings of [
    { chance: 120, velocity: 2 },
    { chance: 55, velocity: -1 },
    { chance: 0.5, velocity: 5 },
  ]) {
    assert.throws(() =>
      parsePhrase({
        ...p,
        layers: [
          { ...layer, events: [{ ...item, variation: settings }, ...layer.events.slice(1)] },
        ],
      }),
    );
  }
  assert.throws(() =>
    parsePhrase({
      ...p,
      layers: [{ ...layer, variation: { seed: Infinity, pass: 0, evolve: true } }],
    }),
  );
  assert.throws(() =>
    parsePhrase({
      ...p,
      layers: [
        {
          ...layer,
          events: [
            item,
            { ...layer.events[1], variation: item.variation },
            ...layer.events.slice(2),
          ],
        },
      ],
    }),
  );
  const old = {
    ...p,
    layers: [{ id: layer.id, events: layer.events.map(({ beat, event }) => ({ beat, event })) }],
  };
  assert.deepEqual(parsePhrase(old), old);
  assert.equal(phraseUsesVariation(old), false);
  const legacy = makeProject(
    'Legacy probability-free',
    FACTORY_PRESETS[0],
    old,
    defaultMidiSettings(),
  );
  const oldSave = parseProject({ ...legacy, version: 7 });
  assert.equal(phraseUsesVariation(oldSave.phrase), false);
  assert.deepEqual(encodeMidiFile(oldSave.phrase), encodeMidiFile(old));
  assert.equal(
    makeProject('Seeded notes', FACTORY_PRESETS[0], p, defaultMidiSettings()).version,
    8,
  );
  assert.equal(
    makeProject(
      'Studio only',
      FACTORY_PRESETS[0],
      old,
      defaultMidiSettings(),
      undefined,
      song(p, 1),
    ).version,
    8,
  );
  assert.deepEqual(
    encodeMidiFile(old),
    encodeMidiFile({
      ...old,
      layers: [{ ...old.layers[0], variation: { seed: 1, pass: 0, evolve: false } }],
    }),
  );
});
test('quarter-chance approaches its expected attack count across distinct seeds, with symmetric velocity at midrange', () => {
  let sounding = 0,
    sum = 0;
  for (let i = 0; i < 2048; i++) {
    const p = phraseWith(i, 4),
      layer = p.layers[0],
      attack = layer.events[0];
    attack.variation = { chance: 25, velocity: 16 };
    const e = variedEvent(attack.event, rulesForLayer(layer)?.get(attack), 0);
    if (e?.type === 'noteOn') {
      sounding++;
      sum += Math.round(e.velocity * 127);
      assert.ok(e.velocity >= 48 / 127 && e.velocity <= 80 / 127);
    }
  }
  assert.ok(sounding > 460 && sounding < 570);
  assert.ok(Math.abs(sum / sounding - 64) < 1);
});
