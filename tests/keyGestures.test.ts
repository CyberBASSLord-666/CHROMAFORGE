import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chordBank, KeyGestures, strikeVelocity } from '../src/ui/keyGestures';
import type { PerformanceEvent } from '../src/model/types';

test('virtual strikes preserve fixed velocity and expressive key depth or real pressure', () => {
  const expressive = { velocity: 88, velocityMode: 'expressive' } as const;
  assert.equal(strikeVelocity({ ...expressive, velocityMode: 'fixed' }, 0, 0.02), 88);
  assert.equal(strikeVelocity(expressive, 1), 88);
  assert.equal(strikeVelocity(expressive, 0), 16);
  assert.equal(strikeVelocity(expressive, 1, 0.5), 52);
  assert.equal(strikeVelocity({ ...expressive, velocity: 1 }, 0), 1);
});

test('major and minor chord banks spell diatonic degrees, use distinct playable voicings and remain in MIDI range', () => {
  assert.deepEqual(
    chordBank(48, 0, 'major').map((c) => c.name),
    ['Cmaj7', 'Dm7', 'Em7', 'Fmaj7', 'G7', 'Am7', 'Bm7♭5', 'Cadd9'],
  );
  const minor = chordBank(48, 3, 'minor');
  assert.deepEqual(minor[0].notes, [51, 54, 58, 61]);
  assert.equal(minor[4].name, 'B♭7');
  assert.deepEqual(minor[4].notes, [58, 62, 65, 68]);
  assert.equal(chordBank(48, 6, 'major')[6].name, 'E♯m7♭5');
  for (const scale of ['major', 'minor'] as const)
    for (let octave = -3; octave <= 3; octave++)
      for (let root = 0; root < 12; root++) {
        const bank = chordBank(48 + octave * 12, root, scale);
        assert.equal(bank.length, 8);
        for (const chord of bank) assert.ok(chord.notes.every((n) => n >= 0 && n <= 127));
        assert.equal(new Set(bank.map((c) => c.notes.join(','))).size, 8);
      }
});

test('independent multi-touch IDs release exactly once; highest remaining force wins across shared pitches', () => {
  const events: PerformanceEvent[] = [];
  const keys = new KeyGestures((event) => events.push(event));
  keys.start('touch:1', [60], 45, 30);
  keys.start('touch:2', [60, 64, 67], 94, 70);
  keys.pressure('touch:1', 90);
  keys.end('touch:1');
  keys.pressure('touch:2', 42);
  keys.start('touch:2', [62], 104, 32);
  keys.stop();
  keys.end('touch:2');
  const starts = events.filter((e) => e.type === 'noteOn');
  assert.deepEqual(
    starts.map((e) => e.note),
    [60, 60, 64, 67, 62],
  );
  assert.deepEqual(
    starts.map((e) => e.velocity),
    [45, 94, 94, 94, 104].map((n) => n / 127),
  );
  assert.deepEqual(
    events
      .filter((e) => e.type === 'pressure' && e.note === 60)
      .map((e) => Math.round(e.value * 127)),
    [30, 70, 90, 70, 42, 0],
  );
  assert.equal(new Set(starts.map((e) => e.id)).size, 5);
  assert.deepEqual(
    events
      .filter((e) => e.type === 'noteOff')
      .map((e) => e.id)
      .sort(),
    starts.map((e) => e.id).sort(),
  );
  assert.ok(events.every((e) => e.source === 'keys'));
});

test('a fresh note at the same pitch inherits ongoing aftertouch even when the aggregate force is unchanged', () => {
  const events: PerformanceEvent[] = [];
  const keys = new KeyGestures((e) => events.push(e));
  keys.start('one', [60], 100, 63);
  keys.start('two', [60], 85, 0);
  assert.deepEqual(
    events.map((e) => e.type),
    ['noteOn', 'pressure', 'noteOn', 'pressure'],
  );
  assert.deepEqual(
    events.filter((e) => e.type === 'pressure').map((e) => e.value),
    [63 / 127, 63 / 127],
  );
  keys.stop();
});
