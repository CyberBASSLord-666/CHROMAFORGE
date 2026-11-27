import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PhraseLooper } from '../src/loop/PhraseLooper';
import { parsePhrase } from '../src/loop/phrase';
import type { PerformanceEvent } from '../src/model/types';

const on = (id = 'gesture', note = 60): PerformanceEvent => ({
  type: 'noteOn',
  id,
  source: 'keyboard',
  note,
  velocity: 0.84,
});
const off = (id = 'gesture', note = 60): PerformanceEvent => ({
  type: 'noteOff',
  id,
  source: 'keyboard',
  note,
});
const pedal = (value: number): PerformanceEvent => ({ type: 'sustain', source: 'keyboard', value });
function fixture() {
  let time = 0,
    ready = true;
  const played: { e: PerformanceEvent; t: number }[] = [],
    clicks: number[] = [],
    cuts: string[] = [];
  const loop = new PhraseLooper({
    now: () => time,
    ready: () => ready,
    release: (source) => cuts.push(source),
    click: (t) => clicks.push(t),
    emit: (e, t) => played.push({ e, t }),
  });
  loop.setBars(1);
  return {
    loop,
    played,
    clicks,
    cuts,
    now: () => time,
    ready: (v: boolean) => {
      ready = v;
    },
    at(t: number) {
      while (time + 0.02 < t) {
        time += 0.02;
        loop.tick();
      }
      time = t;
      loop.tick();
    },
    jump(t: number) {
      time = t;
      loop.tick();
    },
  };
}
const approx = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' != ' + expected);

test('records velocity, duration and controller events and schedules the first repeat without a gap', (t) => {
  const f = fixture();
  t.after(() => f.loop.dispose());
  f.loop.record();
  f.loop.capture(on());
  f.at(0.1);
  f.loop.capture({ type: 'bend', source: 'keyboard', value: -0.6 });
  f.at(0.2);
  f.loop.capture({ type: 'pressure', note: 60, source: 'keyboard', value: 0.3 });
  f.at(0.3);
  f.loop.capture({ type: 'automation', target: 'heat', source: 'surface', value: 0.4 });
  f.at(0.4);
  f.loop.capture(off());
  f.at(2.41);
  assert.deepEqual(
    f.played.map((x) => x.e.type),
    ['noteOn', 'bend', 'pressure', 'automation', 'noteOff'],
  );
  for (const [i, expected] of [2, 2.1, 2.2, 2.3, 2.4].entries()) approx(f.played[i].t, expected);
  assert.deepEqual(f.loop.save(), parsePhrase(f.loop.save()));
  assert.equal(f.played[0].e.type === 'noteOn' && f.played[0].e.velocity, 0.84);
  assert.equal(f.played[1].e.type === 'bend' && f.played[1].e.value, -0.6);
  assert.equal(f.played[0].e.source, f.played[4].e.source);
  assert.notEqual(f.played[0].e.source, 'keyboard');
});
test('records physical releases and sustain across wrap and keeps overlapping cycles independent', (t) => {
  const f = fixture();
  t.after(() => f.loop.dispose());
  f.loop.record();
  f.at(1.65);
  f.loop.capture(on());
  f.at(1.8);
  f.loop.capture(pedal(1));
  f.at(2.15);
  f.loop.capture(off());
  f.at(2.25);
  f.loop.capture(pedal(0));
  const layer = f.loop.save().layers[0];
  assert.deepEqual(
    layer.events.map((x) => x.event.type),
    ['noteOn', 'sustain', 'noteOff', 'sustain'],
  );
  approx(layer.events[2].beat, 4.3);
  approx(layer.events[3].beat, 4.5);
  f.at(6.3);
  assert.equal(f.played.length, 8);
  approx(f.played[0].t, 3.65);
  approx(f.played[3].t, 4.25);
  assert.equal(f.played[0].e.source, f.played[3].e.source);
  assert.notEqual(f.played[0].e.source, f.played[4].e.source);
});
test('count-in follows the audio clock, then captures notes held at the downbeat', (t) => {
  const f = fixture();
  t.after(() => f.loop.dispose());
  f.loop.setCountIn(true);
  f.loop.record();
  f.at(0.7);
  assert.equal(f.loop.getSnapshot().mode, 'count-in');
  f.loop.capture(on());
  f.at(2.1);
  f.loop.capture(off());
  f.loop.stop();
  assert.deepEqual(f.clicks, [0, 0.5, 1, 1.5]);
  assert.equal(f.loop.save().layers[0].events[0].beat, 0);
  approx(f.loop.save().layers[0].events[1].beat, 0.2);
});
test('quantizes onsets, preserves duration, pairs repeated notes and closes gestures on input loss', (t) => {
  const f = fixture();
  t.after(() => f.loop.dispose());
  f.loop.setQuantize('1/8');
  f.loop.record();
  f.at(0.17);
  f.loop.capture(on());
  f.at(0.24);
  f.loop.capture(off());
  f.at(0.28);
  f.loop.capture(on());
  f.loop.capture(pedal(1));
  f.at(0.4);
  f.loop.releaseInput('keyboard');
  f.loop.stop();
  const events = parsePhrase(f.loop.save()).layers[0].events;
  const ons = events.filter((x) => x.event.type === 'noteOn'),
    offs = events.filter((x) => x.event.type === 'noteOff');
  assert.deepEqual(
    ons.map((x) => x.beat),
    [0.5, 0.5],
  );
  approx(offs[0].beat - ons[0].beat, 0.14);
  approx(offs[1].beat - ons[1].beat, 0.24);
  assert.equal(events.filter((x) => x.event.type === 'sustain' && x.event.value === 0).length, 1);
});
test('overdubs on a loop boundary, undoes only the last layer, and releases scheduled playback on stop', (t) => {
  const f = fixture();
  t.after(() => f.loop.dispose());
  f.loop.record();
  f.loop.capture(on());
  f.at(0.2);
  f.loop.capture(off());
  f.at(2.25);
  f.loop.overdub();
  assert.equal(f.loop.getSnapshot().mode, 'armed');
  f.at(4.05);
  f.loop.capture(on('second', 72));
  f.at(4.3);
  f.loop.capture(off('second', 72));
  f.at(6.2);
  assert.equal(f.loop.save().layers.length, 2);
  f.loop.undo();
  assert.equal(f.loop.save().layers.length, 1);
  assert.ok(f.cuts.some((s) => s.includes('take-2')));
  f.loop.stop();
  assert.ok(f.cuts.some((s) => s.includes('take-1')));
  const saved = f.loop.save();
  f.loop.clear();
  assert.equal(f.loop.save().layers.length, 0);
  f.loop.load(saved);
  assert.deepEqual(saved, f.loop.save());
});
test('preserves a valid project mid-take and declines malformed looping data', (t) => {
  const f = fixture();
  t.after(() => f.loop.dispose());
  f.loop.record();
  f.loop.capture(on());
  f.loop.capture(pedal(1));
  f.at(0.4);
  const saved = f.loop.save();
  assert.deepEqual(saved, parsePhrase(saved));
  saved.layers[0].events.pop();
  assert.throws(() => f.loop.load(saved), /unclosed/);
  const after = f.loop.save();
  assert.equal(after.layers[0].events.length, 4);
});
test('keeps a continuous playhead across tempo changes and recovers from a suspended clock', (t) => {
  const f = fixture();
  t.after(() => f.loop.dispose());
  f.loop.record();
  f.loop.capture(on());
  f.at(0.2);
  f.loop.capture(off());
  f.at(2.2);
  const before = f.loop.position().absolute;
  f.loop.setTempo(60);
  approx(f.loop.position().absolute, before);
  f.at(3.2);
  assert.ok(f.loop.position().absolute > before + 1 && f.loop.position().absolute < before + 1.1);
  f.jump(200);
  assert.ok(f.played.length < 12);
  f.ready(false);
  f.loop.tick();
  assert.equal(f.loop.getSnapshot().mode, 'stopped');
});
test('automation lanes rewind to the sound heard at the beginning of a pass', (t) => {
  let now = 0;
  const loop = new PhraseLooper({
    now: () => now,
    ready: () => true,
    emit: () => {},
    release: () => {},
    click: () => {},
    readControl: () => 0.18,
  });
  t.after(() => loop.dispose());
  loop.record();
  now = 0.25;
  loop.capture({ type: 'automation', target: 'cutoff', source: 'midi', value: 0.86 });
  now = 0.35;
  loop.capture({ type: 'automation', target: 'cutoff', source: 'midi', value: 0.58 });
  loop.stop();
  const events = parsePhrase(loop.save()).layers[0].events;
  assert.deepEqual(
    events.map((x) => [x.beat, x.event.type === 'automation' && x.event.value]),
    [
      [0, 0.18],
      [0.5, 0.86],
      [0.7, 0.58],
    ],
  );
});
test('a depressed pedal carries already released notes and their polyphonic pressure into recording', (t) => {
  const f = fixture();
  t.after(() => f.loop.dispose());
  f.loop.capture(on());
  f.loop.capture({ type: 'pressure', note: 60, source: 'keyboard', value: 0.67 });
  f.loop.capture(pedal(1));
  f.loop.capture(off());
  f.loop.record();
  f.at(0.3);
  f.loop.capture(pedal(0));
  f.loop.stop();
  const events = parsePhrase(f.loop.save()).layers[0].events;
  assert.deepEqual(
    events.map((x) => x.event.type),
    ['sustain', 'noteOn', 'pressure', 'noteOff', 'sustain'],
  );
  assert.equal(events[0].beat, 0);
  approx(events.at(-1)!.beat, 0.6);
  f.loop.clear();
  f.loop.record();
  f.at(0.5);
  f.loop.stop();
  assert.equal(f.loop.save().layers.length, 0);
});

test('the displayed phrase follows a held key through the wrap without another input event', (t) => {
  const f = fixture();
  t.after(() => f.loop.dispose());
  f.loop.record();
  f.at(1.5);
  f.loop.capture(on());
  f.at(1.8);
  const before = f.loop.getSnapshot().pending!.events.at(-1)!.beat;
  assert.ok(before > 3.3 && before <= 3.6);
  f.at(2.2);
  const after = f.loop.getSnapshot().phrase.layers[0].events.at(-1)!.beat;
  assert.ok(after > 4.1 && after <= 4.4);
  f.loop.capture(off());
  f.at(2.35);
  approx(f.loop.getSnapshot().phrase.layers[0].events.at(-1)!.beat, 4.4);
});
