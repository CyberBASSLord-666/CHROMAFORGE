import { strict as assert } from 'node:assert';
import test from 'node:test';
import { encodeWav, pcm16Code, writePcm24, type WavPrecision } from '../src/audio/wav';
import { measureMasterLevels } from '../src/audio/masterLevels';

function fixture(
  rate: number,
  seconds: number,
  sample: (frame: number, ch: number) => number,
  format: WavPrecision = 'float32',
) {
  const frames = Math.round(rate * seconds);
  const bytes = format === 'float32' ? 4 : format === 'pcm24' ? 3 : 2;
  const data = new ArrayBuffer(bytes * 2 * frames);
  const view = new DataView(data),
    u8 = new Uint8Array(data);
  for (let f = 0; f < frames; f++)
    for (let ch = 0; ch < 2; ch++) {
      const x = sample(f, ch),
        offset = (f * 2 + ch) * bytes;
      if (format === 'float32') view.setFloat32(offset, x, true);
      else if (format === 'pcm24') writePcm24(u8, offset, x);
      else view.setInt16(offset, pcm16Code(x), true);
    }
  return encodeWav([data], rate, format);
}
const near = (actual: number | null, expected: number, tolerance: number) =>
  assert.ok(
    actual !== null && Math.abs(actual - expected) <= tolerance,
    `${actual} differs from ${expected} by more than ${tolerance}`,
  );

test('signed PCM and float give the same integrated loudness and peak at 44.1 and 48 kHz', async () => {
  for (const rate of [44100, 48000])
    for (const format of ['pcm16', 'pcm24', 'float32'] as const) {
      const file = fixture(rate, 2, (f) => 0.1 * Math.sin((2 * Math.PI * 1000 * f) / rate), format);
      const m = await measureMasterLevels(file);
      near(m.integratedLufs, -20.0, 0.08);
      near(m.samplePeakDbfs, -20, 0.01);
      near(m.truePeakDbtp, -20, 0.25);
    }
});

test('false digital headroom at a quarter sample-rate wave is visible in an intersample peak', async () => {
  const rate = 48000;
  const file = fixture(
    rate,
    1,
    (f) =>
      1.1 * Math.sin((Math.PI * f) / 2 + Math.PI / 4) * Math.min(1, f / 480, (rate - 1 - f) / 480),
  );
  const m = await measureMasterLevels(file);
  near(m.samplePeakDbfs, -2.182, 0.02);
  assert.ok(m.truePeakDbtp !== null && m.truePeakDbtp > 0.45 && m.truePeakDbtp < 1.25);
});

test('the relative gate excludes long quiet passages; very short and silent takes retain meaningful peak results', async () => {
  const rate = 48000;
  const tone = (f: number) => Math.sin((2 * Math.PI * 1000 * f) / rate);
  const gated = await measureMasterLevels(
    fixture(rate, 4, (f) => (f < 2 * rate ? 0.1 * tone(f) : 0.0001 * tone(f))),
  );
  near(gated.integratedLufs, -20.35, 0.15);
  const short = await measureMasterLevels(fixture(rate, 0.21, (f) => tone(f) * 0.5));
  assert.equal(short.integratedLufs, null);
  near(short.samplePeakDbfs, -6.0206, 0.01);
  const silent = await measureMasterLevels(fixture(rate, 0.8, () => 0));
  assert.deepEqual(
    [silent.integratedLufs, silent.samplePeakDbfs, silent.truePeakDbtp],
    [null, null, null],
  );
  await assert.rejects(measureMasterLevels(fixture(rate, 0.1, () => NaN)), /invalid floating/);
});
