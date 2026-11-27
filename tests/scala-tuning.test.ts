import { strict as assert } from 'node:assert';
import test from 'node:test';
import { equalTemperament, parseTuning, readScala } from '../src/model/tuning';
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
