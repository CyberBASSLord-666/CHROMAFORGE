import { bounded, record } from '../model/types';

/** Starts are positions within the trimmed source in forward time, including zero. */
export interface SampleSlices {
  starts: number[];
  steps: ({ pad: number; velocity: number } | null)[];
}
const whole = (v: unknown, min: number, max: number, label: string) => {
  const n = bounded(v, min, max, label);
  if (!Number.isInteger(n)) throw Error('Use a whole number for ' + label);
  return n;
};

export function parseSampleSlices(value: unknown): SampleSlices {
  const s = record(value);
  if (!Array.isArray(s.starts) || s.starts.length < 2 || s.starts.length > 8)
    throw Error('A sample kit needs 2–8 slices');
  const starts = s.starts.map((v) => bounded(v, 0, 1, 'slice start'));
  if (starts[0] !== 0 || starts.some((v, i) => v >= 1 || (i > 0 && v <= starts[i - 1])))
    throw Error('Slice starts must increase from zero');
  if (!Array.isArray(s.steps) || s.steps.length !== 16) throw Error('A slice pattern has 16 steps');
  const steps = s.steps.map((v) => {
    if (v === null) return null;
    const hit = record(v);
    return {
      pad: whole(hit.pad, 0, starts.length - 1, 'slice pad'),
      velocity: whole(hit.velocity, 1, 127, 'slice velocity'),
    };
  });
  return { starts, steps };
}
export function makeSliceKit(starts: number[]): SampleSlices {
  const steps: SampleSlices['steps'] = Array(16).fill(null);
  starts.forEach((_, i) => {
    steps[Math.floor((i * 16) / starts.length)] = { pad: i, velocity: 104 };
  });
  return { starts, steps };
}
export function equalSlices(count: number) {
  return Array.from({ length: whole(count, 2, 8, 'pad count') }, (_, i) => i / count);
}
/** Rank local attacks over a preceding energy floor. Preserve leading silence on the first pad. */
export function transientSlices(
  envelope: readonly number[],
  seconds: number,
  limit: number,
): number[] {
  if (!envelope.length || !Number.isFinite(seconds) || seconds <= 0) return [];
  const spacing = Math.max(2, Math.ceil((0.045 * envelope.length) / seconds));
  const max = Math.max(...envelope);
  const candidates: { index: number; strength: number }[] = [];
  for (let i = 1; i < envelope.length - 1; i++) {
    const recent = envelope.slice(Math.max(0, i - 4), i);
    const floor = recent.reduce((sum, v) => sum + v, 0) / recent.length;
    const strength = envelope[i] - Math.max(floor, envelope[i - 1] * 0.8);
    if (strength > Math.max(0.009, max * 0.065) && envelope[i] > floor * 1.35)
      candidates.push({ index: i, strength });
  }
  candidates.sort((a, b) => b.strength - a.strength);
  const indices = [0];
  for (const hit of candidates) {
    if (indices.length >= limit) break;
    if (
      hit.index > envelope.length - spacing ||
      indices.some((i) => Math.abs(i - hit.index) < spacing)
    )
      continue;
    indices.push(hit.index);
  }
  return indices.sort((a, b) => a - b).map((i) => i / envelope.length);
}
export function sliceBounds(
  clip: { trimStart?: number; trimEnd?: number },
  kit: SampleSlices,
  pad: number,
): [number, number] {
  const start = clip.trimStart ?? 0,
    length = (clip.trimEnd ?? 1) - start;
  return [start + length * kit.starts[pad], start + length * (kit.starts[pad + 1] ?? 1)];
}
