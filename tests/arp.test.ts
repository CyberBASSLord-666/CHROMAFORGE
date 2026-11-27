import test from 'node:test';
import assert from 'node:assert/strict';
import { Arpeggiator } from '../src/arp/Arpeggiator';
import { defaultArpSettings, parseArpSettings } from '../src/arp/settings';
import type { PerformanceEvent } from '../src/model/types';

const key = (kind: 'noteOn' | 'noteOff', note: number, source = 'keys'): PerformanceEvent =>
  kind === 'noteOn'
    ? { type: kind, note, source, id: 'n' + note, velocity: 0.83 }
    : { type: kind, note, source, id: 'n' + note };
function instrument(grid: number | null = null) {
  let time = 0,
    bpm = 120,
    enabled = true;
  const pending: { e: PerformanceEvent; at: number }[] = [],
    heard: { e: PerformanceEvent; at: number }[] = [],
    clears: string[] = [];
  const a = new Arpeggiator(
    {
      now: () => time,
      ready: () => enabled,
      bpm: () => bpm,
      beat: () => (grid === null ? null : grid + (time * bpm) / 60),
      schedule: (e, at) => pending.push({ e, at }),
      capture: (e, at) => heard.push({ e, at }),
      clear: (s) => clears.push(s),
      resetLive: () => {},
    },
    false,
  );
  const advance = (end: number) => {
    while (time + 0.01 < end) {
      time += 0.01;
      a.tick();
    }
    time = end;
    a.tick();
  };
  return {
    a,
    heard,
    pending,
    clears,
    advance,
    wake: (at: number) => {
      time = at;
      a.tick();
    },
    bpm: (v: number) => {
      bpm = v;
      a.tempoChanged();
    },
    suspend: () => {
      enabled = false;
      a.tick();
    },
  };
}
test('disabled arp leaves direct input untouched; validated preferences restore without arming', () => {
  const { a, pending } = instrument();
  assert.equal(a.handle(key('noteOn', 60)), false);
  assert.equal(pending.length, 0);
  a.setEnabled(true);
  a.restoreSettings({
    ...defaultArpSettings(),
    order: 'played',
    division: '1/8',
    octaves: 3,
    gate: 0.95,
  });
  assert.equal(a.getSnapshot().enabled, false);
  assert.equal(a.getSettings().octaves, 3);
  assert.throws(() => parseArpSettings({ ...defaultArpSettings(), gate: 1.2 }));
});
test('scheduled ascending pitch and gate are sample-clock based; journal waits for due events', () => {
  const { a, heard, pending, advance } = instrument(0.08);
  a.configure({ ...defaultArpSettings(), gate: 0.5 });
  a.setEnabled(true);
  [60, 64, 67].forEach((n) => a.handle(key('noteOn', n)));
  advance(0.06);
  assert.equal(heard.length, 0);
  assert.ok(pending.length > 0);
  advance(0.79);
  const attacks = heard.filter(({ e }) => e.type === 'noteOn');
  assert.deepEqual(
    attacks.map(({ e }) => ('note' in e ? e.note : 0)),
    [60, 64, 67, 60, 64, 67],
  );
  const releases = heard.filter(({ e }) => e.type === 'noteOff');
  attacks.forEach(({ e, at }, i) => {
    assert.ok(Math.abs(at - (0.085 + i * 0.125)) < 1e-6);
    assert.ok(Math.abs(releases[i].at - at - 0.0625) < 1e-6);
    assert.equal('velocity' in e && e.velocity, 0.83);
  });
});
test('down, up-down, played order and octave extension generate distinct pitch sequences', () => {
  for (const [order, expected] of [
    ['down', [79, 76, 72, 67, 64, 60]],
    ['up-down', [60, 64, 67, 72, 76, 79, 76, 72, 67, 64]],
    ['played', [64, 60, 67, 76, 72, 79]],
  ] as const) {
    const { a, heard, advance } = instrument(0.08);
    a.configure({ ...defaultArpSettings(), order, octaves: 2 });
    a.setEnabled(true);
    [64, 60, 67].forEach((n) => a.handle(key('noteOn', n)));
    advance(0.085 + expected.length * 0.125 - 0.005);
    assert.deepEqual(
      heard.filter((v) => v.e.type === 'noteOn').map((v) => 'note' in v.e && v.e.note),
      expected,
    );
  }
});
test('sustain, bend and poly pressure follow their source; Panic cancels future gates and closes sounding notes', () => {
  const { a, heard, advance, clears } = instrument();
  a.setEnabled(true);
  a.handle({ type: 'bend', source: 'midi:1', value: 0.4 });
  a.handle(key('noteOn', 60, 'midi:1'));
  a.handle({ type: 'pressure', source: 'midi:1', note: 60, value: 0.6 });
  a.handle({ type: 'sustain', source: 'midi:1', value: 1 });
  a.handle(key('noteOff', 60, 'midi:1'));
  advance(0.45);
  const before = heard.filter((v) => v.e.type === 'noteOn').length;
  assert.ok(before >= 4);
  assert.ok(heard.some((v) => v.e.type === 'bend' && v.e.value === 0.4));
  assert.ok(heard.some((v) => v.e.type === 'pressure' && v.e.value === 0.6));
  a.handle({ type: 'sustain', source: 'midi:1', value: 0 });
  advance(1);
  assert.equal(heard.filter((v) => v.e.type === 'noteOn').length, before);
  a.handle(key('noteOn', 72));
  a.stop();
  advance(2);
  const ons = heard.filter((v) => v.e.type === 'noteOn').map((v) => 'id' in v.e && v.e.id);
  assert.deepEqual(
    heard
      .filter((v) => v.e.type === 'noteOff')
      .map((v) => 'id' in v.e && v.e.id)
      .sort(),
    ons.sort(),
  );
  assert.ok(clears.length >= 2);
});
test('audition and missed background ticks do not manufacture recorded playing', () => {
  const { a, heard, pending, advance, suspend } = instrument();
  a.setEnabled(true);
  a.audition();
  advance(4.2);
  assert.ok(pending.length > 15);
  assert.equal(heard.length, 0);
  assert.equal(a.getSnapshot().auditioning, false);
  a.handle(key('noteOn', 61));
  suspend();
  assert.equal(a.getSnapshot().auditioning, false);
});

test('a delayed scheduler renders only intact grid slots and advances the pattern across missed ones', () => {
  const { a, heard, pending, wake } = instrument();
  a.configure({ ...defaultArpSettings(), division: '1/8', gate: 0.68 });
  a.setEnabled(true);
  [48, 52, 55, 59].forEach((n) => a.handle(key('noteOn', n)));
  // At t=.200 we can still dispatch .250. Subsequent callbacks miss .500 by
  // 19.5 ms and 1.000 by 32 ms. Neither may move to the callback timestamp.
  [0.2, 0.2695, 0.5195, 0.692, 0.782, 1.032, 1.181, 1.263, 1.429].forEach(wake);
  const ons = pending.filter((v) => v.e.type === 'noteOn');
  assert.deepEqual(
    ons.map((v) => v.at),
    [0, 0.25, 0.75, 1.25, 1.5],
  );
  assert.deepEqual(
    ons.map((v) => 'note' in v.e && v.e.note),
    [48, 52, 59, 52, 55],
  );
  assert.deepEqual(
    heard.filter((v) => v.e.type === 'noteOn').map((v) => v.at),
    [0, 0.25, 0.75, 1.25],
  );
  for (const { e, at } of ons) {
    const off = pending.find((v) => v.e.type === 'noteOff' && 'id' in e && e.id === v.e.id)!;
    assert.ok(Math.abs(off.at - at - 0.17) < 1e-8);
  }
});
