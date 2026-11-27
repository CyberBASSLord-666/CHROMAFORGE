import { openWavBlob } from '../timeline/assets';
import { parseWaveFrames, type WaveFrames } from '../model/wavetable';

export const CYCLE_LENGTHS = [128, 256, 512, 1024, 2048] as const;

export async function importCycleWav(
  blob: Blob,
  name: string,
  frameLength: number,
): Promise<WaveFrames> {
  if (!CYCLE_LENGTHS.some((n) => n === frameLength))
    throw Error('Choose a supported frame length.');
  if (blob.size > 1024 * 1024) throw Error('Choose a cyclic WAV under 1 MiB.');
  const reader = await openWavBlob(blob);
  const count = reader.frames / frameLength;
  if (!Number.isInteger(count) || count < 1 || count > 8)
    throw Error('The WAV must contain 1 to 8 complete cycles at the selected frame length.');
  const channels = await reader.readFrames(0, reader.frames);
  // One sinusoid table handles all harmonics of the DFT. Each cycle stays in
  // its original phase, including asymmetric and non-zero-phase wave shapes.
  const sin = Float64Array.from({ length: frameLength }, (_, n) =>
    Math.sin((2 * Math.PI * n) / frameLength),
  );
  const frames: number[][] = [];
  for (let frame = 0; frame < count; frame++) {
    const mono = new Float64Array(frameLength);
    for (let i = 0; i < frameLength; i++)
      for (const channel of channels) mono[i] += channel[frame * frameLength + i] / channels.length;
    const peak = mono.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
    if (!(peak > 1e-8)) throw Error('A frame is silent after summing to mono.');
    const scale = 2 / (frameLength * Math.max(1, peak));
    const coefficients: number[] = [];
    for (let harmonic = 1; harmonic <= 32; harmonic++) {
      let cosine = 0,
        sine = 0;
      for (let i = 0; i < frameLength; i++) {
        const k = (i * harmonic) & (frameLength - 1);
        cosine += mono[i] * sin[(k + frameLength / 4) & (frameLength - 1)];
        sine += mono[i] * sin[k];
      }
      coefficients.push(Number((cosine * scale).toFixed(7)), Number((sine * scale).toFixed(7)));
    }
    frames.push(coefficients);
  }
  return parseWaveFrames({
    name:
      name
        .replace(/\.wav$/i, '')
        .trim()
        .slice(0, 96) || 'Imported cycles',
    frames,
  });
}
