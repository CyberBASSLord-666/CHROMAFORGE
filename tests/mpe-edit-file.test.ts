import assert from 'node:assert/strict';
import test from 'node:test';
import { collectNotes, createNote, deleteNote, updateNotes } from '../src/editor/sequence';
import { writeNotePoint } from '../src/editor/NoteExpression';
import { emptyPhrase, parsePhrase, type TimedEvent } from '../src/loop/phrase';
import { encodeMidiFile } from '../src/loop/midiFile';
import { finishMidi, PPQ, Track } from '../src/loop/smf';
import { readMidi, importMidiWindow } from '../src/composer/midiImport';
import { buildStudioSong, previewMidiSong } from '../src/composer/songImport';
import { encodeArrangementMidi } from '../src/studio/songMidi';
import { parseStudio } from '../src/studio/model';
import { chaseLayer } from '../src/studio/chase';
import { expressionBytes, selectRpn } from '../src/midi/mpeWire';
import { TrackOutputState } from '../src/midi/trackOutputState';
import type { ExpressionDimension, PerformanceEvent } from '../src/model/types';

const source = 'touch';
const at = (beat: number, event: PerformanceEvent): TimedEvent => ({ beat, event });
const on = (id: string, note = 60): PerformanceEvent => ({
  type: 'noteOn',
  id,
  note,
  source,
  velocity: 0.8,
});
const off = (id: string, note = 60): PerformanceEvent => ({ type: 'noteOff', id, note, source });
const point = (
  id: string,
  dimension: ExpressionDimension,
  value: number,
  note = 60,
): PerformanceEvent => ({ type: 'noteExpression', id, source, note, dimension, value });
const pedal = (value: number): PerformanceEvent => ({ type: 'sustain', source, value });
const createPhrase = (events: TimedEvent[]) =>
  parsePhrase({ ...emptyPhrase(), bars: 1, layers: [{ id: 'take', events }] });
const duet = () =>
  createPhrase([
    at(0, on('a')),
    at(0, on('b')),
    at(0.25, point('a', 'pitch', 12)),
    at(0.25, point('b', 'pitch', -7)),
    at(0.5, point('a', 'slide', 0.75)),
    at(0.5, point('b', 'pressure', 0.8)),
    at(0.75, { type: 'zoneExpression', source, dimension: 'pitch', value: 1.5 }),
    at(1, pedal(1)),
    at(1.25, off('a')),
    at(1.5, off('b')),
    at(2, pedal(0)),
  ]);
const nearly = (actual: number, wanted: number, tolerance = 0.01) =>
  assert.ok(Math.abs(actual - wanted) < tolerance, actual + ' ≠ ' + wanted);

test('per-note edits, duplication, deletion and chase preserve the identity of overlapping unisons', () => {
  const p = duet();
  const layer = p.layers[0];
  const [a, b] = collectNotes(layer);
  const altered = writeNotePoint(layer, a, 'pitch', 0.75, 18, undefined, true);
  const [nextA, nextB] = collectNotes(altered);
  assert.ok(nextA.expression.length > 12);
  assert.deepEqual(
    nextB.expression.map((p) => [p.offset, p.dimension, p.value]),
    b.expression.map((p) => [p.offset, p.dimension, p.value]),
  );
  const raised = updateNotes(
    altered,
    [nextA],
    (n) => ({ ...n, pitch: 61, start: 0.125, length: 1.5 }),
    4,
  );
  const saved = parsePhrase({ ...p, layers: [raised] }).layers[0];
  const moved = collectNotes(saved).find((n) => n.id === 'a')!;
  nearly(moved.expression.at(-1)!.offset, (0.75 * 1.5) / 1.25);
  assert.ok(
    saved.events.every(
      (row) => row.event.type !== 'noteExpression' || row.event.id !== 'a' || row.event.note === 61,
    ),
  );
  const extra = createNote(saved, { ...moved, start: 2 }, 4, moved.source);
  const copied = parsePhrase({ ...p, layers: [extra.layer] }).layers[0];
  const copyNote = collectNotes(copied).find((n) => n.key === extra.key)!;
  assert.deepEqual(
    copyNote.expression.map((pt) => pt.value),
    moved.expression.map((pt) => pt.value),
  );
  assert.equal(
    collectNotes(parsePhrase({ ...p, layers: [deleteNote(copied, copyNote)] }).layers[0]).length,
    2,
  );
  const chased = chaseLayer(layer, 1.4, 0);
  assert.ok(
    chased.findIndex((e) => e.type === 'noteOn' && e.id === 'a') <
      chased.findIndex((e) => e.type === 'noteExpression' && e.id === 'a'),
  );
  assert.ok(chased.some((e) => e.type === 'noteOff' && e.id === 'a'));
  assert.ok(chased.some((e) => e.type === 'zoneExpression' && e.value === 1.5));
  assert.ok(!chaseLayer(layer, 2.1, 0).some((e) => e.type === 'noteOn'));
});

function checkDuet(events: TimedEvent[]) {
  const [a, b] = collectNotes({ id: 'result', events });
  assert.equal(a.pitch, 60);
  assert.equal(b.pitch, 60);
  assert.notEqual(a.id, b.id);
  const get = (idx: typeof a, axis: ExpressionDimension) =>
    idx.expression.filter((p) => p.dimension === axis).at(-1)!.value;
  nearly(get(a, 'pitch'), 12);
  nearly(get(b, 'pitch'), -7);
  nearly(get(a, 'slide'), 0.75);
  nearly(get(b, 'pressure'), 0.8);
  assert.ok(
    events.some(
      ({ event: e }) =>
        e.type === 'zoneExpression' && e.dimension === 'pitch' && Math.abs(e.value - 1.5) < 0.01,
    ),
  );
  nearly(a.length, 1.25);
  nearly(b.length, 1.5);
}
test('MPE phrase → SMF → phrase and Studio → SMF retains independent notes, manager bend and timed pedal', () => {
  const file = encodeMidiFile(duet());
  const midi = readMidi(file);
  const wire = midi.parts.flatMap((p) => p.messages);
  assert.deepEqual(
    wire.filter((m) => m.kind === 9 && m.b > 0).map((m) => m.channel),
    [1, 2],
  );
  const phrase = importMidiWindow(midi, 1, 1);
  checkDuet(phrase.layers[0].events);
  const preview = previewMidiSong(file);
  assert.equal(preview.parts.length, 1);
  const { studio } = buildStudioSong(preview, preview.parts, 120);
  const reopened = parseStudio(JSON.parse(JSON.stringify(studio)));
  const clip = reopened.tracks[0].clips[reopened.scenes[0].id];
  assert.equal(clip.kind, 'synth');
  checkDuet(clip.phrase.layers[0].events);
  const arranged = importMidiWindow(readMidi(encodeArrangementMidi(reopened, 120)), 1, 1);
  checkDuet(arranged.layers[0].events);
});

test('upper-zone standard file groups members and chases independent state at an interior bar', () => {
  const file = new Track(),
    master = 15;
  selectRpn(master, 6, 8, (bytes) => file.event(0, bytes));
  file.event(0, [0x9e, 61, 90]);
  file.event(0, [0x99, 71, 80]);
  file.event(PPQ, [0xb0 | 14, 74, 104]);
  file.event(PPQ, expressionBytes(9, 'pitch', -10, 48));
  file.event(5 * PPQ, [0x8e, 61, 0]);
  file.event(6 * PPQ, [0x89, 71, 0]);
  const bytes = finishMidi([file.finish(8 * PPQ)]);
  const preview = previewMidiSong(bytes);
  assert.deepEqual(
    preview.parts.map((p) => [p.channel, p.kind]),
    [[16, 'synth']],
  );
  const window = importMidiWindow(readMidi(bytes), 2, 1);
  const [a, b] = collectNotes(window.layers[0]);
  assert.deepEqual([a.pitch, a.start, a.length, b.pitch, b.start, b.length], [61, 0, 1, 71, 0, 2]);
  nearly(a.expression.find((p) => p.dimension === 'slide')!.value, 104 / 127);
  nearly(b.expression.find((p) => p.dimension === 'pitch')!.value, -10);
});

test('16 sustained unisons spill into a separately declared port without reusing a sounding member', () => {
  const rows: TimedEvent[] = [at(0, pedal(1))];
  for (let i = 0; i < 16; i++)
    rows.push(
      at(i / 32, on('n' + i)),
      at(i / 32, point('n' + i, 'pitch', i)),
      at(i / 32 + 0.01, off('n' + i)),
    );
  rows.push(at(3, pedal(0)));
  const file = encodeMidiFile(createPhrase(rows));
  const attacks = readMidi(file).parts.flatMap((p) =>
    p.messages.filter((m) => m.kind === 9 && m.b > 0),
  );
  assert.equal(new Set(attacks.map((m) => m.port + '/' + m.channel)).size, 16);
  const imported = importMidiWindow(readMidi(file), 1, 1);
  assert.equal(imported.layers.flatMap(collectNotes).length, 16);
});

test('hardware late arm routes the same pitch on different members, restores touches and protects pedal-held members', () => {
  const state = new TrackOutputState(true, 2);
  for (const { event } of duet().layers[0].events.filter((r) => r.beat <= 1.25)) state.apply(event);
  const bytes: number[][] = [];
  state.chase((b) => bytes.push(b));
  assert.ok(bytes.some((b) => b.join() === '145,60,102'));
  assert.ok(bytes.some((b) => b.join() === '146,60,102'));
  assert.ok(bytes.some((b) => b.join() === expressionBytes(1, 'pitch', 12, 96).join()));
  assert.ok(bytes.some((b) => b.join() === expressionBytes(2, 'pitch', -7, 96).join()));
  const planned = state.copy();
  planned.apply(on('c', 65), (b) => bytes.push(b));
  assert.equal(bytes.at(-1)![0], 0x93);
  planned.apply(pedal(0));
  planned.apply(on('d', 67), (b) => bytes.push(b));
  assert.equal(bytes.at(-1)![0], 0x91);
});

test('pedal-held bends precede the wire release for external receivers and restore the physical key-up on import', () => {
  const original = createPhrase([
    at(0, on('a')),
    at(0.1, pedal(1)),
    at(0.5, off('a')),
    at(0.75, point('a', 'pitch', 7)),
    at(1, point('a', 'slide', 0.82)),
    at(1.5, pedal(0)),
  ]);
  const midi = readMidi(encodeMidiFile(original));
  const message = midi.parts.flatMap((p) => p.messages).find((m) => m.kind === 8)!;
  assert.equal(message.beat, 1);
  assert.equal(message.keyUpBeat, 0.5);
  const layer = importMidiWindow(midi, 1, 1).layers[0];
  const [n] = collectNotes(layer);
  assert.equal(n.length, 0.5);
  const tail = n.expression.filter((p) => p.offset > n.length);
  assert.deepEqual(
    tail.map((p) => p.dimension),
    ['pitch', 'slide'],
  );
  nearly(tail[0].value, 7);
  nearly(tail[1].value, 0.82);
});

test('arranged cutoff automation is labelled separately from MPE CC74 slide', () => {
  const p = previewMidiSong(encodeMidiFile(duet()));
  const { studio } = buildStudioSong(p, p.parts, 120);
  const clip = studio.tracks[0].clips[studio.scenes[0].id];
  assert.equal(clip.kind, 'synth');
  clip.phrase.layers[0].events.push(
    at(0.37, { type: 'automation', source: 'panel', target: 'cutoff', value: 0.6 }),
  );
  const encoded = encodeArrangementMidi(studio, 120);
  const restored = previewMidiSong(encoded);
  const sequence = buildStudioSong(restored, restored.parts, 120).studio.tracks[0].clips[
    'midi-scene-1'
  ];
  assert.equal(sequence.kind, 'synth');
  const e = sequence.phrase.layers[0].events.find(
    (row) => row.event.type === 'automation' && row.event.target === 'cutoff',
  );
  assert.ok(e && e.event.type === 'automation');
  nearly(e.event.value, 0.6);
  assert.ok(
    !sequence.phrase.layers[0].events.some(
      (row) =>
        row.event.type === 'zoneExpression' &&
        row.event.dimension === 'slide' &&
        Math.abs(row.beat - 0.37) < 0.01,
    ),
  );
});

test('an MPE key released exactly on a scene boundary is not retriggered in an independently launched second scene', () => {
  const f = new Track();
  selectRpn(0, 6, 2, (b) => f.event(0, b));
  f.event(0, [0x91, 58, 99]);
  f.event(32 * PPQ, [0x81, 58, 0]);
  f.event(32 * PPQ, [0x92, 65, 91]);
  f.event(33 * PPQ, [0x82, 65, 0]);
  const source = finishMidi([f.finish(36 * PPQ)]);
  const preview = previewMidiSong(source);
  const { studio } = buildStudioSong(preview, preview.parts, 120);
  const b = studio.tracks[0].clips[studio.scenes[1].id];
  assert.equal(b.kind, 'synth');
  assert.deepEqual(
    collectNotes(b.phrase.layers[0]).map((n) => n.pitch),
    [65],
  );
  const output = readMidi(encodeArrangementMidi(studio, 120)).parts.flatMap((p) => p.messages);
  assert.deepEqual(
    output.filter((m) => m.kind === 9 && m.b).map((m) => [m.beat, m.a]),
    [
      [0, 58],
      [32, 65],
    ],
  );
  assert.deepEqual(
    output.filter((m) => m.kind === 8).map((m) => [m.beat, m.a]),
    [
      [32, 58],
      [33, 65],
    ],
  );
});

test('a pedal-tail point can be created, resized and duplicated to a key outside the sustain window', () => {
  const p = createPhrase([
    at(0, on('a')),
    at(0.25, pedal(1)),
    at(0.5, off('a')),
    at(1.5, pedal(0)),
  ]);
  const [n] = collectNotes(p.layers[0]);
  const after = writeNotePoint(p.layers[0], n, 'pitch', 1.25, 4, undefined, false);
  const [shaped] = collectNotes(after);
  assert.equal(shaped.expression[0].offset, 1.25);
  const moved = updateNotes(after, [shaped], (a) => ({ ...a, start: 2, length: 0.5 }), 4);
  const relocated = collectNotes(parsePhrase({ ...p, layers: [moved] }).layers[0])[0];
  assert.equal(relocated.expression[0].value, 4);
  assert.ok(relocated.expression[0].offset <= relocated.length);
  const copy = createNote(after, { ...shaped, start: 2 }, 4, shaped.source);
  const duplicated = collectNotes(parsePhrase({ ...p, layers: [copy.layer] }).layers[0]);
  assert.equal(duplicated.length, 2);
  assert.ok(duplicated.every((n) => n.expression[0].value === 4));
});

test('MPE export combines conventional and zone-wide expression as the voice engine does', () => {
  const p = createPhrase([
    at(0, on('a')),
    at(0, point('a', 'pitch', 0)),
    at(0.25, { type: 'bend', source, value: 0.5 }),
    at(0.5, { type: 'zoneExpression', source, dimension: 'pitch', value: 3 }),
    at(0.75, { type: 'pressure', source, value: 0.8 }),
    at(1, { type: 'zoneExpression', source, dimension: 'pressure', value: 0.2 }),
    at(2, off('a')),
  ]);
  const notes = importMidiWindow(readMidi(encodeMidiFile(p, 4)), 1, 1).layers[0].events;
  const manager = notes.flatMap((row) => (row.event.type === 'zoneExpression' ? [row.event] : []));
  nearly(manager.filter((e) => e.dimension === 'pitch').at(-1)!.value, 5);
  nearly(manager.filter((e) => e.dimension === 'pressure').at(-1)!.value, 0.8);
});
