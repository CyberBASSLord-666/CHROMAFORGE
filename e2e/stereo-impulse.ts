import assert from 'node:assert/strict';

// At -180 dBFS this is about one sixtieth of half a signed PCM24 step.
// Web Audio's float rendering can leave smaller residues around a fractional seek.
const maximumOffTargetAmplitude = 1e-9;

export function measureStereoImpulse(pcm: Buffer, expectedFrame: number) {
  const frames = pcm.length / 8;
  assert(Number.isInteger(frames) && Number.isInteger(expectedFrame));
  assert(expectedFrame >= 0 && expectedFrame < frames);
  const channels = [0, 1].map((channel) => {
    let peak = 0;
    let peakFrame = 0;
    let offTargetPeak = 0;
    for (let frame = 0; frame < frames; frame++) {
      const sample = pcm.readFloatLE(8 * frame + 4 * channel);
      assert(Number.isFinite(sample), `Non-finite signal in channel ${channel} at frame ${frame}`);
      const absolute = Math.abs(sample);
      if (absolute > peak) {
        peak = absolute;
        peakFrame = frame;
      }
      if (frame !== expectedFrame) offTargetPeak = Math.max(offTargetPeak, absolute);
    }
    return {
      peakFrame,
      offTargetPeak,
      sampleAtTarget: pcm.readFloatLE(8 * expectedFrame + 4 * channel),
    };
  });
  return { frames, expectedFrame, maximumOffTargetAmplitude, channels };
}

export function assertStereoImpulse(measurement: ReturnType<typeof measureStereoImpulse>) {
  const expectedAmplitudes = [0.5, -0.25];
  for (const [channel, result] of measurement.channels.entries()) {
    assert.equal(result.peakFrame, measurement.expectedFrame, `Peak frame in channel ${channel}`);
    assert(
      Math.abs(result.sampleAtTarget - expectedAmplitudes[channel]) < 5e-7,
      `Wrong amplitude or polarity in channel ${channel}: ${result.sampleAtTarget}`,
    );
    assert(
      result.offTargetPeak <= maximumOffTargetAmplitude,
      `Signal outside the impulse frame in channel ${channel}: ${result.offTargetPeak}`,
    );
  }
}
