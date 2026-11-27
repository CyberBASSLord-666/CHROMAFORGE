import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PhraseLooper } from '../src/loop/PhraseLooper';
import { emptyPhrase, parsePhrase, type Layer, type Phrase } from '../src/loop/phrase';
import {
  changePoint,
  collectNotes,
  createNote,
  deleteNote,
  pointsFor,
  replaceLayer,
  updateNotes,
} from '../src/editor/sequence';
import type { PerformanceEvent } from '../src/model/types';

const fixture = (): Phrase =>
  parsePhrase({
    ...emptyPhrase(),
    bars: 1,
    layers: [
      {
        id: 'take',
        events: [
          {
            beat: 0.123456789,
            event: { type: 'noteOn', source: 'keys', id: 'outer', note: 64, velocity: 0.7333311 },
          },
          { beat: 0.24, event: { type: 'sustain', source: 'keys', value: 1 } },
          {
            beat: 1.51,
            event: { type: 'noteOn', source: 'keys', id: 'inner', note: 64, velocity: 0.45 },
          },
          { beat: 1.6, event: { type: 'pressure', source: 'keys', note: 64, value: 0.381 } },
          {
            beat: 2.8,
            event: { type: 'automation', source: 'surface', target: 'heat', value: 0.65 },
          },
          { beat: 3.7, event: { type: 'noteOff', source: 'keys', id: 'inner', note: 64 } },
          { beat: 4.15, event: { type: 'noteOff', source: 'keys', id: 'outer', note: 64 } },
          { beat: 4.5, event: { type: 'sustain', source: 'keys', value: 0 } },
        ],
      },
    ],
  });
function events(...events: PerformanceEvent[]): Layer {
  return { id: 'a', events: events.map((event, i) => ({ beat: i / 4, event })) };
}
const ctrl = (l: Layer) =>
  l.events.filter((x) => x.event.type !== 'noteOn' && x.event.type !== 'noteOff');

test('changes only the selected gesture of overlapping unisons and retains release-tail precision', () => {
  const p = fixture(),
    layer = p.layers[0],
    [outer, inner] = collectNotes(layer);
  assert.equal(outer.id, 'outer');
  assert.equal(inner.id, 'inner');
  const next = updateNotes(layer, [outer], (n) => ({ ...n, start: 0.25, pitch: 68 }), 4);
  const saved = parsePhrase({ ...p, layers: replaceLayer(p, next) }).layers[0];
  const [a, b] = collectNotes(saved);
  assert.deepEqual([a.pitch, a.start, a.velocity], [68, 0.25, 0.7333311]);
  assert.ok(Math.abs(a.length - outer.length) < 1e-12);
  assert.equal(b.id, 'inner');
  assert.equal(b.pitch, 64);
  assert.deepEqual(ctrl(saved), ctrl(layer));
  const trimmed = deleteNote(saved, a);
  assert.deepEqual(
    collectNotes(trimmed).map((x) => x.id),
    ['inner'],
  );
  assert.deepEqual(ctrl(trimmed), ctrl(layer));
});
test('creates independent note pairs for composition and duplication and rejects invalid edits', () => {
  const layer = events(),
    values = { start: 3.75, length: 1.25, pitch: 127, velocity: 0.99 };
  const a = createNote(layer, values, 4),
    b = createNote(a.layer, values, 4);
  assert.notEqual(a.key, b.key);
  const notes = collectNotes(
    parsePhrase({ ...emptyPhrase(), bars: 1, layers: [b.layer] }).layers[0],
  );
  assert.equal(notes.length, 2);
  assert.equal(notes[0].start + notes[0].length, 5);
  assert.throws(() => createNote(layer, { ...values, start: 4 }, 4), /start inside/);
  assert.throws(() => updateNotes(b.layer, notes, (n) => ({ ...n, pitch: 128 }), 4), /MIDI note/);
});
test('edits individual automation points without merging unrelated channels, sources or keys', () => {
  let l = events(
    { type: 'pressure', source: 'keys', value: 0.4 },
    { type: 'pressure', source: 'keys', note: 64, value: 0.7 },
    { type: 'pressure', source: 'keys', note: 61, value: 0.5 },
    { type: 'automation', source: 'keys', target: 'motion', value: 0.6 },
    { type: 'automation', source: 'surface', target: 'motion', value: 0.2 },
  );
  const [poly] = pointsFor(l, 'poly', 'keys', 64);
  l = changePoint(l, 'poly', 'keys', 64, 4, poly.index, { beat: 4.25, value: 0.83 });
  assert.deepEqual(
    pointsFor(l, 'poly', 'keys', 64).map((p) => [p.beat, p.value]),
    [[4.25, 0.83]],
  );
  assert.equal(pointsFor(l, 'pressure', 'keys', 61)[0].value, 0.4);
  assert.equal(pointsFor(l, 'poly', 'keys', 61)[0].value, 0.5);
  const [target] = pointsFor(l, 'motion', 'keys', 60);
  l = changePoint(l, 'motion', 'keys', 60, 4, target.index, null);
  assert.deepEqual(pointsFor(l, 'motion', 'keys', 60), []);
  assert.equal(pointsFor(l, 'motion', 'surface', 60)[0].value, 0.2);
  const p = changePoint(l, 'bend', 'keys', 60, 4, null, { beat: 0.75, value: -0.5 });
  assert.equal(pointsFor(p, 'bend', 'keys', 60)[0].value, -0.5);
});
test('sustain editing leaves every recorded pedal closed and never silently deletes its required final release', () => {
  const hold = changePoint(events(), 'sustain', 'keys', 60, 4, null, { beat: 3.7, value: 1 });
  const saved = parsePhrase({ ...emptyPhrase(), bars: 1, layers: [hold] }).layers[0];
  const points = pointsFor(saved, 'sustain', 'keys', 60);
  assert.deepEqual(
    points.map((p) => [p.beat, p.value]),
    [
      [3.7, 1],
      [4, 0],
    ],
  );
  assert.throws(
    () => changePoint(saved, 'sustain', 'keys', 60, 4, points[1].index, null),
    /final release/,
  );
});
test('editor history replays/saves actual edited layers and survives tempo changes without crossing project boundaries', (t) => {
  let now = 0;
  const sounded: PerformanceEvent[] = [];
  const loop = new PhraseLooper({
    ready: () => true,
    now: () => now,
    release: () => {},
    click: () => {},
    emit: (e) => sounded.push(e),
  });
  t.after(() => loop.dispose());
  loop.load(fixture());
  const original = loop.getSnapshot().phrase;
  const layer = original.layers[0],
    [n] = collectNotes(layer);
  const changed = updateNotes(layer, [n], (v) => ({ ...v, start: 0, pitch: 75 }), 4);
  loop.editLayers(original.layers, replaceLayer(original, changed));
  assert.ok(loop.canUndoEdit);
  assert.throws(() => loop.editLayers(original.layers, [layer]), /changed/);
  loop.setTempo(142);
  loop.undoEdit();
  assert.deepEqual(loop.save().layers, original.layers);
  assert.equal(loop.save().bpm, 142);
  loop.redoEdit();
  assert.equal(collectNotes(loop.save().layers[0])[0].pitch, 75);
  loop.play();
  assert.ok(sounded.some((e) => e.type === 'noteOn' && e.note === 75));
  assert.throws(() => loop.undoEdit(), /Stop/);
  now = 0.1;
  loop.stop();
  loop.load(fixture());
  assert.equal(loop.canUndoEdit, false);
  assert.equal(loop.canRedoEdit, false);
});

test('retiming an imported recycled gesture ID can overlap its next use without changing the neighbour', () => {
  const layer = events(
    { type: 'noteOn', source: 'keys', id: 'k', note: 60, velocity: 0.8 },
    { type: 'noteOff', source: 'keys', id: 'k', note: 60 },
    { type: 'noteOn', source: 'keys', id: 'k', note: 67, velocity: 0.7 },
    { type: 'noteOff', source: 'keys', id: 'k', note: 67 },
  );
  const [first] = collectNotes(layer);
  const updated = updateNotes(layer, [first], (n) => ({ ...n, start: 0.55 }), 4);
  const p = parsePhrase({ ...emptyPhrase(), bars: 1, layers: [updated] });
  const [neighbour, moved] = collectNotes(p.layers[0]);
  assert.equal(neighbour.id, 'k');
  assert.equal(neighbour.start, 0.5);
  assert.notEqual(moved.id, 'k');
  assert.equal(moved.start, 0.55);
  assert.equal(moved.pitch, 60);
});
