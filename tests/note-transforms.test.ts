import assert from 'node:assert/strict';
import test from 'node:test';
import { collectNotes, updateNotes, type EditorNote } from '../src/editor/sequence';
import { keysAfterEdit, previewTransform } from '../src/editor/noteTransforms';
import { parsePhrase, emptyPhrase, type Layer } from '../src/loop/phrase';

const note = (start: number, pitch = 61, length = 0.5): EditorNote => ({
  start,
  pitch,
  length,
  velocity: 0.625,
  key: start + '/' + pitch,
  source: 'keys',
  id: 'key',
  on: -1,
  off: -1,
});
test('scale fitting chooses nearest valid pitches at MIDI boundaries and equidistant tones, preserving valid notes', () => {
  const ns = [note(0, 0), note(0.5, 61), note(1, 64), note(2, 127)];
  const m = previewTransform(ns, { kind: 'scale', root: 0, scale: 'Major' }, 4);
  assert.deepEqual(
    [...m].map(([k, v]) => [k, v.pitch]),
    [[ns[1].key, 60]],
  );
  const extreme = previewTransform([ns[0]], { kind: 'scale', root: 1, scale: 'Dorian' }, 4);
  assert.equal(extreme.get(ns[0].key)?.pitch, 1);
});
test('velocity ramps follow musical time and chord starts, blend with performed dynamics and have an exact no-op baseline', () => {
  const ns = [note(0, 60), note(1, 62), note(1, 64), note(3, 66)];
  const op = { kind: 'velocity' as const, first: 40, last: 100, strength: 100 };
  const full = previewTransform(ns, op, 4);
  assert.deepEqual(
    [...full.values()].map((n) => Math.round(n.velocity * 127)),
    [40, 60, 60, 100],
  );
  const half = previewTransform(ns, { ...op, strength: 50 }, 4);
  assert.equal(half.get(ns[0].key)?.velocity, ns[0].velocity + (40 / 127 - ns[0].velocity) / 2);
  assert.equal(previewTransform(ns, { ...op, strength: 0 }, 4).size, 0);
  assert.equal(previewTransform([ns[1], ns[2]], op, 4).get(ns[2].key)?.velocity, 40 / 127);
});
test('stretch anchors at earliest selected attack, scales tails and rejects the whole out-of-range operation', () => {
  const ns = [note(1), note(2.25, 63, 2)];
  let m = previewTransform(ns, { kind: 'stretch', percent: 200 }, 4);
  assert.equal(m.get(ns[0].key)?.start, 1);
  assert.deepEqual([m.get(ns[1].key)?.start, m.get(ns[1].key)?.length], [3.5, 4]);
  assert.throws(() => previewTransform(ns, { kind: 'stretch', percent: 400 }, 4), /start inside/);
  assert.deepEqual(
    ns.map((n) => n.start),
    [1, 2.25],
  );
  assert.equal(previewTransform(ns, { kind: 'stretch', percent: 100 }, 4).size, 0);
});
test('continuous eighth swing maps attacks and releases, preserves fixed endpoints, chord alignment, existing microtiming and zero swing', () => {
  const ns = [
    note(0, 60, 0.5),
    note(0.5, 62, 0.5),
    note(0.5, 66, 0.5),
    note(0.75, 67, 0.25),
    note(1, 70, 1),
    note(3.75, 72, 0.75),
  ];
  const m = previewTransform(ns, { kind: 'swing', percent: 100 }, 4);
  assert.deepEqual(
    [...m.values()].map((n) => [n.start, n.length]),
    [
      [0, 0.75],
      [0.75, 0.25],
      [0.75, 0.25],
      [0.875, 0.125],
      [3.875, 0.875],
    ],
  );
  assert.equal(previewTransform(ns, { kind: 'swing', percent: 0 }, 4).size, 0);
  const precise = note(2.1250000002, 60, 0.249999999);
  assert.equal(previewTransform([precise], { kind: 'swing', percent: 0 }, 4).size, 0);
});
test('swing preserves instantaneous attacks and recycled gesture selection, and unselected expression remains byte-equivalent', () => {
  const l: Layer = { id: 'recorded', events: [] };
  for (const [a, b, p] of [
    [0, 0.5, 60],
    [0.5, 1, 60],
    [1.5, 1.5, 63],
  ]) {
    l.events.push(
      { beat: a, event: { type: 'noteOn', source: 'keys', id: 'repeat', note: p, velocity: 0.7 } },
      { beat: b, event: { type: 'noteOff', source: 'keys', id: 'repeat', note: p } },
    );
  }
  l.events.push({ beat: 0.75, event: { type: 'bend', source: 'keys', value: 0.5 } });
  const input = parsePhrase({ ...emptyPhrase(), bars: 1, layers: [l] }).layers[0],
    ns = collectNotes(input).slice(1);
  const changes = previewTransform(ns, { kind: 'swing', percent: 50 }, 4);
  const changed = updateNotes(input, ns, (n) => changes.get(n.key) ?? n, 4);
  const indices = new Set(ns.map((n) => n.on)),
    keys = [...keysAfterEdit(changed, indices).values()];
  const result = parsePhrase({ ...emptyPhrase(), bars: 1, layers: [changed] }).layers[0];
  assert.deepEqual(
    collectNotes(result)
      .filter((n) => keys.includes(n.key))
      .map((n) => [n.start, n.length]),
    [
      [0.625, 0.375],
      [1.625, 0],
    ],
  );
  assert.deepEqual(
    input.events.filter((e) => e.event.type === 'bend'),
    result.events.filter((e) => e.event.type === 'bend'),
  );
  assert.equal(collectNotes(result)[0].length, 0.5);
});
