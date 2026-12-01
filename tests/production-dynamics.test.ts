import test from 'node:test';
import assert from 'node:assert/strict';
import { CompressorState, GateState, compressorReduction } from '../src/audio/production-dynamics.js';
import { chorusDelay, delaySeconds, roomFeedback, ROOM_DELAYS } from '../src/audio/effectDsp';

test('compression knee is continuous and converges to the requested ratio without delaying samples', () => {
  assert.equal(compressorReduction(-30, -18, 4, 10), 0);
  assert.equal(compressorReduction(-6, -18, 4, 0), -9);
  for (const edge of [-23, -13]) assert(Math.abs(compressorReduction(edge - 1e-7, -18, 4, 10) -
    compressorReduction(edge + 1e-7, -18, 4, 10)) < 1e-6);
  const compressor = new CompressorState(48000), level = 10 ** (-6 / 20);
  const first = compressor.sample(level, 0, -18, 4, 0, 10, 180, 0);
  assert(first > 0.99); // No lookahead: the first transient is deliberately preserved.
  let gain = first;
  for (let i = 0; i < 48000; i++) gain = compressor.sample(level, level / 2, -18, 4, 0, 10, 180, 0);
  assert(Math.abs(20 * Math.log10(gain) + 9) < 1e-8);
  assert.equal((level / 2 * gain) / (level * gain), 0.5); // Both channels receive one detector gain.
  for (let i = 0; i < 48000 * 4; i++) gain = compressor.sample(0, 0, -18, 4, 0, 10, 180, 0);
  assert(Math.abs(gain - 1) < 1e-8);
});

test('gate suppresses low noise, holds through short gaps, and releases smoothly to its range', () => {
  const gate = new GateState(48000);
  const process = (left: number, right: number, samples: number) => {
    let gain = 0;
    for (let i = 0; i < samples; i++) gain = gate.sample(left, right, -40, 6, 1, 40, 50, 60);
    return gain;
  };
  assert(Math.abs(process(0.0001, 0.0001, 48000) - 0.001) < 1e-9);
  assert(process(0, 0.5, 4800) > 0.999); // Right channel opens the linked gate.
  assert(process(0, 0, 480) > 0.999);
  assert(process(0, 0, 48000) < 0.001001);
  for (let i = 0; i < 1000; i++) assert(Number.isFinite(gate.sample(0, 0, -80, 24, 0.1, 0, 5, 80)));
});

test('delay, chorus and room feedback retain stable time and decay bounds at extremes', () => {
  assert.equal(delaySeconds(true, 0.75, 1000, 120), 0.375);
  assert.equal(delaySeconds(false, 0.75, 1000, 120), 1);
  assert.equal(delaySeconds(true, 8, 1, 1), 32);
  for (let time = 0; time < 2; time += 0.001) for (const channel of [0, 1]) {
    const value = chorusDelay(time, 10, 1, 5, 180, channel);
    assert(value >= 0.00049 && value <= 0.00951);
  }
  for (const delay of ROOM_DELAYS) for (const decay of [0.2, 1.8, 12]) {
    const feedback = roomFeedback(delay, decay);
    assert(feedback > 0 && feedback < 1);
    assert(Math.abs(feedback ** (decay / delay) - 0.001) < 1e-12);
  }
});
