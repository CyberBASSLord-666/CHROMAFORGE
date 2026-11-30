import { SCALES } from '../composer/pattern';

export const ROWS_PER_PAGE = 16;
export const MIDI_PITCHES = Array.from({ length: 128 }, (_, pitch) => pitch);
export type PitchView = 'chromatic' | 'fold' | 'scale';
export const ROW_SCALES = {
  ...SCALES,
  'Major pentatonic': [0, 2, 4, 7, 9],
  'Minor pentatonic': [0, 3, 5, 7, 10],
  Blues: [0, 3, 5, 6, 7, 10],
  'Harmonic minor': [0, 2, 3, 5, 7, 8, 11],
  'Melodic minor (ascending)': [0, 2, 3, 5, 7, 9, 11],
  Phrygian: [0, 1, 3, 5, 7, 8, 10],
  Lydian: [0, 2, 4, 6, 7, 9, 11],
  Locrian: [0, 1, 3, 5, 6, 8, 10],
  'Whole tone': [0, 2, 4, 6, 8, 10],
} as const;
export type RowScale = keyof typeof ROW_SCALES;

export function inRowScale(pitch: number, root: number, scale: RowScale) {
  return (ROW_SCALES[scale] as readonly number[]).includes((pitch - root + 12) % 12);
}

export function pitchInScale(pitch: number, root: number, scale: RowScale) {
  const pitches: readonly number[] = ROW_SCALES[scale];
  for (let distance = 0; distance <= 12; distance++) {
    // Ties resolve down, except when that pitch is outside MIDI's range.
    for (const candidate of [pitch - distance, pitch + distance]) {
      if (candidate >= 0 && candidate <= 127 && pitches.includes((candidate - root + 12) % 12))
        return candidate;
    }
  }
  return pitch;
}
export function availablePitchRows(
  mode: PitchView,
  used: ReadonlySet<number>,
  root: number,
  scale: RowScale,
): number[] {
  if (mode === 'scale')
    return MIDI_PITCHES.filter((pitch) => used.has(pitch) || inRowScale(pitch, root, scale));
  if (mode === 'fold' && used.size) return MIDI_PITCHES.filter((pitch) => used.has(pitch));
  return MIDI_PITCHES;
}

/** Find the closest playable or already-written pitch. Equidistant pitches resolve down. */
export function nearestRowIndex(rows: readonly number[], pitch: number) {
  return rows.reduce(
    (best, row, i) => (Math.abs(row - pitch) < Math.abs(rows[best] - pitch) ? i : best),
    0,
  );
}

export function draggedPitch(
  rows: readonly number[],
  original: number,
  verticalRows: number,
  chromatic: boolean,
) {
  if (chromatic) return Math.max(0, Math.min(127, original - verticalRows));
  const index = rows.indexOf(original);
  return index < 0 ? original : rows[Math.max(0, Math.min(rows.length - 1, index - verticalRows))];
}
