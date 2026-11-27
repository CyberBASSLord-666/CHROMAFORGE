import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compose, defaultPattern, STYLES, SCALES } from '../src/composer/pattern';
import { readMidi, importMidiWindow, suggestedLength } from '../src/composer/midiImport';
import { encodeMidiFile } from '../src/loop/midiFile';
import { parsePhrase, noteSpans } from '../src/loop/phrase';

test('all generator styles and scales produce editable, in-key notes with matched releases', () => {
  for (const scale of Object.keys(SCALES) as (keyof typeof SCALES)[])
    for (const style of STYLES) {
      const p = compose(
        { ...defaultPattern, scale, style, root: 11, swing: 0.24, gate: 1, seventh: true, bars: 8 },
        143,
      );
      assert.deepEqual(parsePhrase(p), p);
      const spans = noteSpans(p.layers[0].events);
      assert.ok(spans.length >= 32);
      for (const note of spans) {
        assert.ok((SCALES[scale] as readonly number[]).includes((note.note + 1) % 12));
        assert.ok(note.end > note.beat && note.end <= 32);
      }
    }
});
test('MIDI file round-trip retains loop length, tail, automation, overlapping notes and pedal', () => {
  const src = 'played';
  const p = parsePhrase({
    bpm: 143,
    bars: 1,
    quantize: 'off',
    metronome: false,
    countIn: false,
    layers: [
      {
        id: 'a',
        events: [
          { beat: 0, event: { type: 'noteOn', source: src, note: 55, velocity: 0.8, id: 'a' } },
          { beat: 0.5, event: { type: 'bend', source: src, value: -0.5 } },
          { beat: 1, event: { type: 'noteOn', source: src, note: 55, velocity: 0.4, id: 'b' } },
          { beat: 2, event: { type: 'sustain', source: src, value: 1 } },
          { beat: 2.75, event: { type: 'automation', source: src, target: 'drive', value: 1 } },
          { beat: 3, event: { type: 'noteOff', source: src, note: 55, id: 'a' } },
          { beat: 4.25, event: { type: 'noteOff', source: src, note: 55, id: 'b' } },
          { beat: 4.75, event: { type: 'sustain', source: src, value: 0 } },
        ],
      },
    ],
  });
  const song = readMidi(encodeMidiFile(p));
  assert.equal(suggestedLength(song), 1);
  const restored = importMidiWindow(song, 1, 1);
  const notes = restored.layers.flatMap((l) => noteSpans(l.events));
  assert.deepEqual(
    notes.map((n) => [n.beat, n.end]),
    [
      [0, 3],
      [1, 4.25],
    ],
  );
  assert.equal(restored.bpm, 143);
  assert.ok(
    restored.layers.some((l) =>
      l.events.some((e) => e.event.type === 'automation' && e.event.target === 'drive'),
    ),
  );
  assert.ok(
    restored.layers.some((l) =>
      l.events.some((e) => e.event.type === 'sustain' && e.beat === 4.75),
    ),
  );
});
test('a mid-song selection starts with bent and already-held notes and caps out-of-window releases', () => {
  const source = 'test';
  const p = parsePhrase({
    bpm: 100,
    bars: 4,
    countIn: false,
    metronome: false,
    quantize: 'off',
    layers: [
      {
        id: 'x',
        events: [
          { beat: 1, event: { type: 'bend', value: 0.5, source } },
          { beat: 2, event: { type: 'noteOn', id: 'a', velocity: 0.6, note: 60, source } },
          { beat: 9, event: { type: 'noteOff', id: 'a', note: 60, source } },
        ],
      },
    ],
  });
  const song = readMidi(encodeMidiFile(p));
  const selected = importMidiWindow(song, 2, 1);
  assert.deepEqual(
    noteSpans(selected.layers[0].events).map((n) => [n.beat, n.end]),
    [[0, 4]],
  );
  assert.equal(selected.layers[0].events[0].event.type, 'bend');
  assert.throws(() => importMidiWindow(song, 100, 1), /No notes/);
});
test('MIDI import rejects truncated chunks, invalid timing and oversized files', () => {
  const bytes = encodeMidiFile(compose(defaultPattern, 120));
  assert.throws(() => readMidi(bytes.subarray(0, bytes.length - 1)), /incomplete/);
  const copy = bytes.slice();
  copy[12] = 128;
  assert.throws(() => readMidi(copy), /PPQ/);
  assert.throws(() => readMidi(new Uint8Array(4 * 1024 * 1024 + 1)), /4 MiB/);
});

import { makeProject, parseProject, exportProject, FACTORY_PRESETS } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { demoStudio, emptyStudio } from '../src/studio/model';
import { defaultArpSettings } from '../src/arp/settings';
test('Studio and arpeggiator round-trip through v3; v2 migrates without changing old notes', () => {
  const p = makeProject(
    'Portable session',
    FACTORY_PRESETS[1],
    compose(defaultPattern, 137),
    defaultMidiSettings(),
    undefined,
    demoStudio(),
    { order: 'down', division: '1/8', octaves: 3, gate: 0.8 },
  );
  assert.deepEqual(parseProject(exportProject(p)), p);
  const { studio, arp, ...legacy } = p;
  assert.ok(studio.tracks.length > 1 && arp.octaves === 3);
  assert.deepEqual(parseProject({ ...legacy, version: 2 }), {
    ...p,
    studio: emptyStudio(),
    arp: defaultArpSettings(),
  });
  assert.throws(() => parseProject({ ...p, arp: { ...arp, octaves: 7 } }));
  assert.throws(() => parseProject({ ...p, studio: { ...studio, scenes: [] } }));
});

test('bar starts omit notes ending on the downbeat and keep ordered retriggers, surviving unisons and pedal sound', () => {
  // The two older C keys are ahead of the new C in the physical note-off FIFO.
  // Only the first old C ends on the boundary; its matching release must vanish with it.
  const m = (beat: number, kind: number, a: number, b: number, channel = 0) => ({
    beat,
    kind,
    a,
    b,
    channel,
  });
  const song = {
    parts: [
      {
        name: 'Keys',
        messages: [
          m(1, 9, 60, 32),
          m(2, 9, 60, 72),
          m(2, 11, 64, 127, 1),
          m(2, 9, 62, 53, 1),
          m(3, 8, 62, 0, 1),
          m(3, 9, 64, 84, 2),
          m(3, 9, 65, 93, 3),
          m(3, 9, 67, 102, 4),
          m(4, 9, 60, 111),
          m(4, 9, 60, 0),
          m(4, 11, 64, 0, 1), // An already-latched D no longer sounds.
          m(4, 11, 64, 127, 2),
          m(4, 8, 64, 0, 2), // Pedal first: the E remains audible.
          m(4, 8, 65, 0, 3),
          m(4, 11, 64, 127, 3), // Key up first: the F is gone.
          m(4, 11, 64, 127, 4),
          m(4, 8, 67, 0, 4),
          m(4, 11, 64, 0, 4), // Both releases land now.
          m(5, 8, 60, 0),
          m(5, 11, 64, 0, 2),
          m(6, 8, 60, 0),
        ],
      },
    ],
    tempos: [],
    beats: 6,
    loopEnd: null,
    varyingMeter: false,
  };
  const events = importMidiWindow(song, 2, 1).layers[0].events;
  assert.deepEqual(
    noteSpans(events).map((n) => [n.note, Math.round(n.velocity * 127), n.beat, n.end]),
    [
      [64, 84, 0, 0],
      [60, 72, 0, 1],
      [60, 111, 0, 2],
    ],
  );
  const eHeld = events.filter((e) => e.event.source === 'file-0-2');
  assert.deepEqual(
    eHeld.map((e) => [e.beat, e.event.type]),
    [
      [0, 'noteOn'],
      [0, 'sustain'],
      [0, 'noteOff'],
      [1, 'sustain'],
    ],
  );
  const gate100 = {
    ...song,
    parts: [{ name: 'Full gate', messages: [m(0, 9, 48, 100), m(4, 8, 48, 64)] }],
  };
  assert.throws(() => importMidiWindow(gate100, 2, 1), /No notes/);
});
