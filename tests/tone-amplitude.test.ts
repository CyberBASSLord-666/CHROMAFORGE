import assert from 'node:assert/strict';
import test from 'node:test';
import { toneAmplitude } from '../e2e/tone-amplitude';

test('known tone amplitude is independent of phase, sample rate, non-cycle-aligned windows and DC', () => {
  for (const rate of [16000, 44100, 48000, 96000]) {
    for (const seconds of [0.0057, 0.013, 0.06, 0.073]) {
      for (const phase of [0, 0.13, Math.PI / 2, 2.43, Math.PI, 5.71]) {
        for (const dc of [-0.23, 0, 0.31]) {
          const amplitude = 0.12, frequency = 440, count = Math.round(seconds * rate);
          const samples = Float64Array.from({ length: count }, (_, i) =>
            dc + amplitude * Math.sin(2 * Math.PI * frequency * (i + 317) / rate + phase));
          assert(Math.abs(toneAmplitude(samples, frequency, rate) - amplitude) < 1e-12,
            JSON.stringify({ rate, seconds, phase, dc }));
        }
      }
    }
    for (const dc of [0, 0.19, -0.37])
      assert(toneAmplitude(new Float64Array(Math.round(0.06 * rate)).fill(dc), 440, rate) < 1e-12);
  }
});

test('PCM16 mixer windows retain the quarter-gain and unity ratios without hiding real gain errors', () => {
  const sourceAmplitude = 0.12 * 0.8 / Math.sqrt(2);
  // Allow two PCM16 codes across the independently quantized numerator and
  // denominator. This remains well below the acceptance's 0.005 ratio limit.
  const ratioQuantizationBudget = 2 / (32768 * sourceAmplitude);
  for (const rate of [44100, 48000]) {
    const count = Math.round(0.06 * rate), delay = Math.floor(0.006 * rate);
    const window = (start: number, gain = 1) => Float64Array.from({ length: count }, (_, i) =>
      Math.round(32767 * sourceAmplitude * gain * Math.sin(2 * Math.PI * 440 * (start + i - delay) / rate)) / 32768);
    const baseline = toneAmplitude(window(Math.round(0.15 * rate)), 440, rate);
    // At 44.1 kHz this constant-gain pair produces about 1.00587 with the old
    // 60 ms DFT normalization, reproducing the acceptance failure independently.
    const restoredStart = Math.round(44567 / 44100 * rate);
    for (const ratio of [0.25, 1, 0.99, 1.01]) {
      const measured = toneAmplitude(window(restoredStart, ratio), 440, rate) / baseline;
      assert(Math.abs(measured - ratio) < ratioQuantizationBudget, JSON.stringify({ rate, ratio, measured }));
      if (ratio === 0.99 || ratio === 1.01) assert(Math.abs(measured - 1) > 0.005);
    }
  }
});

test('tone fitting rejects invalid, non-finite and unresolvable measurement inputs', () => {
  for (const samples of [[], [0, 1], [0, NaN, 0], [0, Infinity, 0]])
    assert.throws(() => toneAmplitude(samples, 440, 44100), RangeError);
  for (const frequency of [0, -440, NaN, Infinity, 22050, 30000])
    assert.throws(() => toneAmplitude([0, 1, 0], frequency, 44100), RangeError);
  for (const rate of [0, -44100, NaN, Infinity])
    assert.throws(() => toneAmplitude([0, 1, 0], 440, rate), RangeError);
  assert.throws(() => toneAmplitude([0, 1, 0], 1e-10, 44100), RangeError);
});
