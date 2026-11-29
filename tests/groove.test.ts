import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { extractGroove, grooveChanges, parseGrooves } from '../src/loop/groove';
import { collectNotes, replaceLayer, updateNotes, type EditorNote } from '../src/editor/sequence';
import { emptyPhrase, type Layer } from '../src/loop/phrase';

const note = (start: number, velocity: number, i = 0): EditorNote => ({
  key: 'n' + i,
  on: i * 2,
  off: i * 2 + 1,
  start,
  velocity,
  length: 0.4,
  pitch: 60,
  source: 'a',
  id: 'n' + i,
});
test('groove extraction averages observed attacks by occurrence, preserves signed feel and leaves sparse slots empty', () => {
  const g = extractGroove(
    'Pocket',
    [note(0.625, 0.8), note(0.625, 0.6), note(2.6, 0.9), note(0.98, 0.45)],
    2,
    2,
  );
  assert.equal(g.steps.length, 4);
  assert.equal(g.steps[0], null);
  assert.equal(g.steps[3], null);
  assert.ok(Math.abs(g.steps[1]!.offset - 0.225) < 1e-8);
  assert.ok(Math.abs(g.steps[1]!.velocity - 0.8) < 1e-8);
  assert.ok(g.steps[2]!.offset < 0);
  assert.deepEqual(parseGrooves(JSON.parse(JSON.stringify([g]))), [g]);
  assert.throws(() => parseGrooves([g, g]));
  assert.throws(() => parseGrooves([{ ...g, steps: [{ offset: 3, velocity: 0 }] }]));
  assert.throws(() => parseGrooves([{ ...g, name: ' ' }]));
  assert.deepEqual(parseGrooves(undefined), []);
});
test('blending timing and accents preserves overlaps and paired gates, control messages and unchanged slots', () => {
  const from = extractGroove('Shuffle', [note(0.625, 0.95), note(1.5, 0.55)], 2, 2);
  const layer: Layer = {
    id: 'layer',
    events: [
      { beat: 0.5, event: { type: 'noteOn', source: 'keys', id: 'a', note: 60, velocity: 0.3 } },
      { beat: 0.5, event: { type: 'noteOn', source: 'keys', id: 'b', note: 60, velocity: 0.6 } },
      { beat: 0.8, event: { type: 'sustain', source: 'keys', value: 1 } },
      { beat: 1.1, event: { type: 'noteOff', source: 'keys', id: 'b', note: 60 } },
      { beat: 1.25, event: { type: 'noteOff', source: 'keys', id: 'a', note: 60 } },
      { beat: 1.5, event: { type: 'sustain', source: 'keys', value: 0 } },
    ],
  };
  const ns = collectNotes(layer),
    changes = grooveChanges(ns, from, 4, 0.5, 1);
  const next = replaceLayer(
    { ...emptyPhrase(), layers: [layer] },
    updateNotes(layer, ns, (n) => changes.get(n.key) ?? n, 4),
  )[0];
  assert.deepEqual(
    collectNotes(next).map((n) => n.start),
    [0.5625, 0.5625],
  );
  assert.deepEqual(
    collectNotes(next).map((n) => n.length),
    ns.map((n) => n.length),
  );
  assert.ok(collectNotes(next).every((n) => Math.abs(n.velocity - 0.95) < 1e-9));
  assert.deepEqual(
    next.events.filter((i) => i.event.type === 'sustain'),
    layer.events.filter((i) => i.event.type === 'sustain'),
  );
  assert.equal(grooveChanges(ns, from, 4, 0, 0).size, 0);
  assert.equal(grooveChanges([note(1, 0.7)], from, 4, 1, 1).size, 0);
});
test('timing near loop boundaries respects the original gate when the second-cycle tail is full', () => {
  const g = extractGroove('late', [note(0.1, 0.7)], 2, 1);
  const n = { ...note(3.99, 0.7), length: 4.01 };
  assert.equal(grooveChanges([n], g, 4, 1, 0).size, 0);
});

test('repeatable groove timing varies individual attacks independently of timing, velocity, selection and traversal', () => {
  const pocket = extractGroove('Pocket', [note(0.575, 0.75)], 2, 2);
  const targets = Array.from({ length: 16 }, (_, i) => ({ ...note(2, 0.45, i), pitch: 60 + i }));
  const groove = { ...pocket, randomTiming: { amount: 100, seed: 18 } };
  const changed = grooveChanges(targets, groove, 4, 0, 0);
  assert.equal(changed.size, targets.length);
  assert.ok(new Set([...changed.values()].map((n) => n.start)).size > 12);
  assert.ok(
    [...changed.values()].every(
      (n) => Math.abs(n.start - 2) <= 0.25 && n.velocity === 0.45 && n.length === 0.4,
    ),
  );
  const parsed = parseGrooves([JSON.parse(JSON.stringify(groove))])[0];
  assert.deepEqual(grooveChanges([...targets].reverse(), parsed, 4, 0, 0), changed);
  assert.deepEqual(
    grooveChanges([targets[7]], parsed, 4, 0, 0).get(targets[7].key),
    changed.get(targets[7].key),
  );
  const half = grooveChanges(
    targets,
    { ...pocket, randomTiming: { amount: 50, seed: 18 } },
    4,
    0,
    0,
  );
  assert.ok(Math.abs((half.get('n7')!.start - 2) * 2 - (changed.get('n7')!.start - 2)) < 1e-10);
  assert.notDeepEqual(
    grooveChanges(targets, { ...pocket, randomTiming: { amount: 100, seed: 19 } }, 4, 0, 0),
    changed,
  );
  assert.equal(
    grooveChanges(targets, { ...pocket, randomTiming: { amount: 0, seed: 19 } }, 4, 0, 0).size,
    0,
  );
  assert.deepEqual(parseGrooves([{ ...pocket, randomTiming: { amount: 0, seed: 1 } }]), [pocket]);
  for (const randomTiming of [
    null,
    {},
    { amount: 100.5, seed: 1 },
    { amount: 100, seed: -1 },
    { amount: 10, seed: 65536 },
  ])
    assert.throws(() => parseGrooves([{ ...pocket, randomTiming }]));
});
