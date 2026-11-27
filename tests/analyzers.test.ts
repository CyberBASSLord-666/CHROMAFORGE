import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PitchDetector, pitchLabel, spectrumPeak } from '../src/stage/analyzerMath';

test('chromatic pitch measures sine and harmonic signals across sample rates with calibrated A4 and no MIDI activity', () => {
  const detector = new PitchDetector();
  let worst = 0;
  for (const rate of [44100, 48000, 96000, 192000]) {
    const fftSize = rate > 110000 ? 32768 : rate > 60000 ? 16384 : 8192;
    for (const hz of [
      27.5, 41.203, 55, 82.4069, 110, 220, 261.626, 293.665, 432, 440, 466.164, 880, 1760, 3520,
      4186.009,
    ]) {
      for (const harmonics of [false, true]) {
        const left = new Float32Array(fftSize),
          right = Float32Array.from({ length: fftSize }, (_, i) => {
            const a = (2 * Math.PI * i * hz) / rate + 0.7;
            return (
              0.18 * Math.sin(a) +
              (harmonics ? 0.16 * Math.sin(2 * a + 0.2) + 0.09 * Math.sin(3 * a + 0.5) : 0)
            );
          });
        const measured = detector.read({ sampleRate: rate, fftSize, left, right });
        assert.ok(measured, 'No detection for ' + hz + ' Hz at ' + rate);
        const cents = Math.abs(1200 * Math.log2(measured.hz / hz));
        worst = Math.max(worst, cents);
        assert.ok(cents < 4, hz + ' Hz at ' + rate + ': ' + cents + ' cents');
      }
    }
  }
  console.info('Worst pitch error over 120 calibrated tones: ' + worst.toFixed(3) + ' cents');
  assert.deepEqual(pitchLabel(432, 432), { note: 'A4', cents: 0 });
  assert.ok(Math.abs(pitchLabel(440, 432).cents - 31.7666536) < 0.0001);
});
test('meter rejects silence, DC and deterministic noise; spectrometer retains antiphase and quiet-channel peaks', () => {
  const detector = new PitchDetector(),
    fftSize = 8192,
    rate = 48000;
  let seed = 0x1234567;
  for (const factory of [
    () => 0,
    () => 0.03,
    () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return 0.1 * (seed / 2 ** 32 - 0.5);
    },
  ]) {
    const data = Float32Array.from({ length: fftSize }, factory);
    assert.equal(detector.read({ left: data, right: data, fftSize, sampleRate: rate }), null);
  }
  const left = new Float32Array(fftSize / 2).fill(-Infinity),
    right = left.slice();
  assert.equal(spectrumPeak({ left, right, fftSize, sampleRate: rate }), null);
  const bin = 229;
  for (const [i, d] of [
    [-1, -4.5],
    [0, 0],
    [1, -4.5],
  ])
    right[bin + i] = -20 + 20 * Math.log10(0.42 / 2) + d;
  const peak = spectrumPeak({ left, right, fftSize, sampleRate: rate });
  assert.ok(peak);
  assert.ok(Math.abs(peak.hz - (bin * rate) / fftSize) < 0.001);
  assert.ok(Math.abs(peak.db + 20) < 0.001);
});
