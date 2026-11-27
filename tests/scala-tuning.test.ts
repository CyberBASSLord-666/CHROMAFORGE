import { strict as assert } from 'node:assert';
import test from 'node:test';
import { equalTemperament, parseTuning, readKeyboardMap, readScala } from '../src/model/tuning';
import { FACTORY_PRESETS, parsePatch } from '../src/model/presets';
import { InstrumentDSP } from '../src/audio/instrument.js';

const read = (s: string) =>
  readScala(new TextEncoder().encode(s).buffer, 'untitled.scl', equalTemperament());
test('Scala intervals accept signed cents, sub-unison ratios, bare integer ratios and annotations', () => {
  const scale = read(
    ' ! comment\r\n\r\n5\r\n-5.0 cents\r\n1 / 2 low\r\n+.5 raised\r\n2147483647/2147483647 unison\r\n3\r\n',
  );
  assert.equal(scale.name, 'untitled');
  assert.equal(scale.cents.length, 5);
  assert.deepEqual(scale.cents.slice(0, 4), [-5, -1200, 0.5, 0]);
  assert.ok(Math.abs(scale.cents[4] - 1200 * Math.log2(3)) < 1e-10);
  assert.deepEqual(parsePatch({ ...FACTORY_PRESETS[0], tuning: scale }).tuning, scale);
});
test('Scala validation rejects malformed/oversized input before a patch can change', () => {
  for (const body of [
    '0',
    '-3/2',
    '3/0',
    '3/2/1',
    '3 / xx',
    '25000.0',
    '2147483648/2147483648',
    'NaN',
    '1e6',
  ])
    assert.throws(() => read('Broken\n1\n' + body), body);
  assert.throws(() => read('Count\n2\n2/1'));
  assert.throws(() => read('Count\n257\n2/1'));
  assert.throws(() => read('x'.repeat(65537)));
  assert.throws(() => parseTuning({ ...equalTemperament(), referenceNote: 0.5 }));
  assert.throws(() => parseTuning({ ...equalTemperament(), referenceHz: Infinity }));
});
test('live mono legato and held voices use the reference and invert repeat intervals below it', () => {
  const dsp = new InstrumentDSP(48000);
  const tuning = { ...read('Test\n2\n3/2\n3/1'), referenceNote: 60, referenceHz: 240 };
  dsp.apply({ type: 'patch', values: { mode: 'mono', tuning } });
  const play = (note: number) =>
    dsp.apply({ type: 'noteOn', note, id: String(note), source: 'scala', velocity: 1 });
  play(60);
  assert.equal(dsp.voices[0].targetHz, 240);
  play(59);
  assert.ok(Math.abs(dsp.voices[0].targetHz - 120) < 1e-9);
  play(62);
  assert.ok(Math.abs(dsp.voices[0].targetHz - 720) < 1e-9);
  dsp.apply({ type: 'patch', values: { tuning: null } });
  assert.ok(Math.abs(dsp.voices[0].targetHz - 440 * 2 ** ((62 - 69) / 12)) < 1e-9);
});

test('Scala keyboard maps support signed degree extensions, repeated/unmapped keys and zero-sized linear maps', () => {
  const scale = read('Unison and fifth\n2\n3/2\n2/1');
  const map = (s: string) =>
    readKeyboardMap(new TextEncoder().encode(s).buffer, 'Lower manual.kbm', scale);
  const tuning = map('! test\n5 ! length\n40\n76\n60\n62\n300.0\n-2\n0\nx\n-1\n-1\n');
  assert.deepEqual(tuning.keyboardMap?.degree, [0, null, -1, -1, null]);
  assert.deepEqual(parseTuning(JSON.parse(JSON.stringify(tuning))), tuning);
  const synth = new InstrumentDSP(48000);
  synth.apply({ type: 'patch', values: { tuning, mode: 'mono' } });
  const start = (n: number) =>
    synth.apply({ type: 'noteOn', note: n, velocity: 1, source: 'kbm', id: String(n) });
  start(62);
  assert.ok(Math.abs(synth.voices[0].targetHz - 300) < 1e-9);
  start(63);
  assert.ok(Math.abs(synth.voices[0].targetHz - 300) < 1e-9);
  start(60);
  assert.ok(Math.abs(synth.voices[0].targetHz - 400) < 1e-9);
  start(61);
  assert.equal(synth.keys.length, 3);
  assert.equal(synth.voices[0].note, 60);
  start(65);
  assert.ok(Math.abs(synth.voices[0].targetHz - 200) < 1e-9);
  start(55);
  assert.ok(Math.abs(synth.voices[0].targetHz - 800) < 1e-9);
  start(38);
  assert.ok(Math.abs(synth.voices[0].targetHz - 440 * 2 ** ((38 - 69) / 12)) < 1e-9);
  const linear = map('0\n0\n127\n60\n61\n300.0\n2');
  synth.apply({ type: 'patch', values: { tuning: linear } });
  start(60);
  assert.ok(Math.abs(synth.voices[0].targetHz - 200) < 1e-9);
  for (const text of [
    '3\n0\n127\n60\n61\n440\n12\n0\nx\n5',
    '257\n0\n127\n60\n60\n440\n12',
    '1\n90\n12\n60\n60\n440\n12\n0',
    '2\n0\n127\n60\n60\n440\n12\n0\nq',
  ])
    assert.throws(() => map(text));
});
test('remapping a held key to x in mono releases it and restores a still-held mapped key', () => {
  const synth = new InstrumentDSP(48000);
  synth.apply({ type: 'patch', values: { mode: 'mono' } });
  for (const n of [60, 61])
    synth.apply({ type: 'noteOn', source: 'x', note: n, id: String(n), velocity: 1 });
  const tuning = readKeyboardMap(
    new TextEncoder().encode('2\n0\n127\n60\n60\n318\n12\n0\nx').buffer,
    'Split.kbm',
    equalTemperament(),
  );
  synth.apply({ type: 'patch', values: { tuning } });
  assert.equal(synth.voices.filter((v: { held: boolean }) => v.held).length, 1);
  assert.equal(synth.voices.find((v: { held: boolean }) => v.held).targetHz, 318);
  assert.equal(synth.keys.length, 1);
});
