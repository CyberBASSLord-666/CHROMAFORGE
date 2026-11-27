import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PerformanceHistory } from '../src/capture/History';
import { FACTORY_PRESETS, getControl, setControl, type PerformanceEvent } from '../src/model';
import { parsePhrase, noteSpans } from '../src/loop/phrase';

const [pad, bass] = FACTORY_PRESETS;
const on = (note: number, id = String(note), source = 'keys'): PerformanceEvent => ({
  type: 'noteOn',
  source,
  id,
  note,
  velocity: 0.73,
});
const off = (note: number, id = String(note), source = 'keys'): PerformanceEvent => ({
  type: 'noteOff',
  source,
  id,
  note,
});
const bend = (value: number, source = 'keys'): PerformanceEvent => ({
  type: 'bend',
  source,
  value,
});
const sustain = (value: number, source = 'keys'): PerformanceEvent => ({
  type: 'sustain',
  source,
  value,
});
const pressure = (value: number, note?: number): PerformanceEvent => ({
  type: 'pressure',
  source: 'keys',
  value,
  note,
});
const sweep = (value: number): PerformanceEvent => ({
  type: 'automation',
  source: 'surface',
  target: 'cutoff',
  value,
});

test('unarmed take preserves original patch and timing after silence, patch changes, panic and idle expression', () => {
  const history = new PerformanceHistory();
  let changes = 0;
  const unsubscribe = history.subscribe(() => changes++);
  history.input(1, on(60), pad, 120);
  history.input(1.25, on(64), pad, 120);
  history.input(1.75, off(60), pad, 120);
  history.input(2, off(64), pad, 120);
  history.boundary(3, pad, 120, false);
  history.boundary(3, bass, 120, true);
  history.input(80, bend(0.5), bass, 120);
  const take = history.capture(200).render(2);
  assert.deepEqual(take.patch, pad);
  assert.deepEqual(
    noteSpans(take.phrase.layers[0].events).map((n) => [n.note, n.beat, n.end]),
    [
      [60, 0, 1.5],
      [64, 0.5, 2],
    ],
  );
  assert.equal(take.notes, 2);
  assert.equal(changes, 1);
  history.input(201, on(32), bass, 120);
  assert.equal(history.capture(202).render(1).patch.id, bass.id);
  history.reset();
  assert.equal(changes, 2);
  assert.throws(() => history.capture(204), /Play a note/);
  unsubscribe();
});

test('left edge reconstructs pressure, bend, pedal-held notes and initial cutoff while closing every held gesture', () => {
  const h = new PerformanceHistory();
  h.input(0, bend(0.33), pad, 120);
  h.input(0, on(60), pad, 120);
  h.input(0.2, sustain(1), pad, 120);
  h.input(0.3, pressure(0.7, 60), pad, 120);
  h.input(1, off(60), pad, 120);
  h.input(1.5, sweep(0.3), pad, 120);
  const changed = setControl(pad, 'cutoff', 0.3);
  h.input(4.5, on(64), changed, 120);
  h.input(5, sweep(0.8), changed, 120);
  const take = h.capture(6).render(1);
  assert.deepEqual(parsePhrase(take.phrase), take.phrase);
  const list = take.phrase.layers[0].events;
  assert.ok(Math.abs(getControl(take.patch, 'cutoff') - 0.3) < 0.00001);
  assert.ok(list.some((v) => v.beat === 0 && v.event.type === 'bend' && v.event.value === 0.33));
  assert.ok(
    list.some(
      (v) =>
        v.beat === 0 && v.event.type === 'pressure' && v.event.note === 60 && v.event.value === 0.7,
    ),
  );
  assert.ok(list.some((v) => v.beat === 0 && v.event.type === 'noteOn' && v.event.note === 60));
  assert.ok(list.some((v) => v.beat === 1 && v.event.type === 'noteOn' && v.event.note === 64));
  assert.ok(
    list.some((v) => v.beat === 2 && v.event.type === 'automation' && v.event.value === 0.8),
  );
  assert.ok(list.some((v) => v.beat === 4 && v.event.type === 'sustain' && v.event.value === 0));
  assert.ok(list.some((v) => v.beat === 4 && v.event.type === 'noteOff' && v.event.note === 64));
});

test('long holds cover the requested audio-clock bars and snapshots stay fixed during later playing', () => {
  const h = new PerformanceHistory();
  h.input(0, on(48), pad, 143);
  const snapshot = h.capture(100);
  for (const bars of [1, 2, 4, 8] as const) {
    const p = snapshot.render(bars).phrase,
      [span] = noteSpans(p.layers[0].events);
    assert.equal(p.bpm, 143);
    assert.equal(span.beat, 0);
    assert.ok(Math.abs(span.end - bars * 4) < 0.00001);
  }
  h.input(105, off(48), pad, 143);
  h.input(108, on(52), pad, 143);
  assert.equal(snapshot.render(4).notes, 1);
  h.boundary(110, bass, 90, true);
  const next = h.capture(110.5).render(1);
  assert.equal(next.phrase.bpm, 90);
  assert.equal(next.patch.id, bass.id);
  assert.deepEqual(
    noteSpans(next.phrase.layers[0].events).map((n) => [n.note, n.end]),
    [[52, 0.75]],
  );
});

test('source reset closes just that input, preserving overlapping live controllers and their releases', () => {
  const h = new PerformanceHistory();
  h.input(0, on(48, 'a', 'midi-A'), pad, 120);
  h.input(0.2, on(55, 'b', 'keys'), pad, 120);
  h.input(0.4, sustain(1, 'keys'), pad, 120);
  h.releaseSource(0.8, 'keys');
  const take = h.capture(2).render(1);
  const spans = noteSpans(take.phrase.layers[0].events);
  assert.deepEqual(
    spans.map((v) => [v.note, v.end]),
    [
      [55, 1.6],
      [48, 4],
    ],
  );
  assert.ok(
    take.phrase.layers[0].events.some(
      (v) => v.beat === 1.6 && v.event.type === 'sustain' && v.event.value === 0,
    ),
  );
});

test('dense input checkpoints a bounded ring and sustained notes survive pruning; idle controller data keeps the last take', () => {
  const h = new PerformanceHistory(8);
  h.input(0, on(60), pad, 120);
  for (let i = 1; i <= 40; i++) h.input(i / 100, bend(i / 127), pad, 120);
  h.input(0.45, off(60), pad, 120);
  const take = h.capture(10).render(8);
  assert.equal(take.notes, 1);
  assert.equal(take.truncated, true);
  assert.ok(take.phrase.layers[0].events.length <= 15);
  for (let i = 1; i <= 200; i++) h.input(0.45 + i / 10, bend((i % 100) / 127), pad, 120);
  assert.equal(h.capture(1000).render(8).notes, 1);
  assert.deepEqual(parsePhrase(take.phrase), take.phrase);
});

test('a new riff after eight silent bars begins at beat zero while shorter rests remain rhythmic', () => {
  const h = new PerformanceHistory();
  h.input(0, on(60), pad, 120);
  h.input(0.1, off(60), pad, 120);
  h.input(2, on(62), pad, 120);
  h.input(2.1, off(62), pad, 120);
  assert.deepEqual(
    noteSpans(h.capture(3).render(8).phrase.layers[0].events).map((n) => n.beat),
    [0, 4],
  );
  h.input(40, on(67), pad, 120);
  h.input(40.2, off(67), pad, 120);
  const spans = noteSpans(h.capture(1000).render(8).phrase.layers[0].events);
  assert.equal(spans.length, 1);
  assert.equal(spans[0].beat, 0);
  assert.equal(spans[0].note, 67);
});
