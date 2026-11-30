import assert from 'node:assert/strict';
import test from 'node:test';
import { assertStereoImpulse, measureStereoImpulse } from '../e2e/stereo-impulse';

const expectedFrame = 3;
function impulse() {
  const pcm = Buffer.alloc(8 * 9);
  pcm.writeFloatLE(0.5, 8 * expectedFrame);
  pcm.writeFloatLE(-0.25, 8 * expectedFrame + 4);
  return pcm;
}
const verify = (pcm: Buffer) => assertStereoImpulse(measureStereoImpulse(pcm, expectedFrame));

test('retains the exact stereo impulse frame with the native WebKit float residual', () => {
  const pcm = impulse();
  pcm.writeFloatLE(2 ** -40, 8 * (expectedFrame - 1));
  pcm.writeFloatLE(-(2 ** -40), 8 * (expectedFrame + 1) + 4);
  verify(pcm);
});

test('rejects one-frame shifts on either channel and a polarity inversion', () => {
  for (const channel of [0, 1]) {
    for (const delta of [-1, 1]) {
      const pcm = impulse();
      const at = 8 * expectedFrame + 4 * channel;
      pcm.writeFloatLE(pcm.readFloatLE(at), at + 8 * delta);
      pcm.writeFloatLE(0, at);
      assert.throws(() => verify(pcm), /Peak frame/);
    }
  }
  const inverted = impulse();
  inverted.writeFloatLE(0.25, 8 * expectedFrame + 4);
  assert.throws(() => verify(inverted), /polarity/);
});

test('rejects leakage anywhere in either channel and non-finite signal', () => {
  for (const channel of [0, 1]) {
    for (const frame of [0, expectedFrame - 1, expectedFrame + 1, 8]) {
      const pcm = impulse();
      pcm.writeFloatLE(-2e-9, 8 * frame + 4 * channel);
      assert.throws(() => verify(pcm), /outside the impulse frame/);
    }
  }
  const invalid = impulse();
  invalid.writeFloatLE(NaN, 4);
  assert.throws(() => verify(invalid), /Non-finite/);
});
