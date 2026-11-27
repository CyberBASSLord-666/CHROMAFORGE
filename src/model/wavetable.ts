export const TABLE_NAMES = ['prism', 'reed', 'fold', 'hollow', 'vowel', 'alloy', 'custom'] as const;
export type TableName = (typeof TABLE_NAMES)[number];
export const TABLE_LABELS: Record<TableName, string> = {
  prism: 'Prism comb',
  reed: 'Reed ranks',
  fold: 'Fold current',
  hollow: 'Hollow pipes',
  vowel: 'Vowel choir',
  alloy: 'Struck alloy',
  custom: 'Imported cycles',
};
/** Interleaved cosine/sine Fourier coefficients for harmonics 1 through 32.
 * The DC term is deliberately absent. These coefficients travel in the patch. */
export interface WaveFrames {
  name: string;
  frames: number[][];
}
export function parseWaveFrames(value: unknown): WaveFrames {
  const data = value as Partial<WaveFrames> | null;
  if (
    !data ||
    typeof data.name !== 'string' ||
    !data.name.trim() ||
    data.name.length > 96 ||
    !Array.isArray(data.frames) ||
    !data.frames.length ||
    data.frames.length > 8 ||
    !data.frames.every(
      (frame) =>
        Array.isArray(frame) &&
        frame.length === 64 &&
        frame.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 2),
    )
  ) {
    throw Error('Invalid wavetable. Use up to eight frames of 32 harmonics.');
  }
  if (data.frames.some((frame) => !frame.some((v) => Math.abs(v) > 1e-6)))
    throw Error('Each wavetable frame needs an audible harmonic.');
  return { name: data.name, frames: data.frames.map((f) => f.map((value) => value || 0)) };
}
