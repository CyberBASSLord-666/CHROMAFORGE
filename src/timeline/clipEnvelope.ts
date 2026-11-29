/** Gain breakpoints use original recording seconds, including after trims and warps. */
export interface ClipGainPoint {
  second: number;
  gain: number;
  curve: 'linear' | 'hold';
}
export const MAX_CLIP_GAIN_POINTS = 128;
export const MAX_TIMELINE_GAIN_POINTS = 32768;

export function parseClipEnvelope(value: unknown, duration: number): ClipGainPoint[] {
  if (!Array.isArray(value) || value.length > MAX_CLIP_GAIN_POINTS)
    throw Error('A clip volume envelope can contain up to 128 points.');
  let previous = -1;
  return value.map((point) => {
    if (!point || typeof point !== 'object') throw Error('Invalid clip volume point.');
    const { second, gain, curve } = point;
    if (!Number.isFinite(second) || second < 0 || second > duration || second <= previous)
      throw Error('Volume points need distinct, increasing positions inside the source recording.');
    if (!Number.isFinite(gain) || gain < 0 || gain > 2)
      throw Error('Clip volume must be between 0 and 200 percent.');
    if (curve !== 'linear' && curve !== 'hold') throw Error('Choose a linear or hold curve.');
    previous = second;
    return { second, gain, curve };
  });
}

/** Index of the last point at or before a coordinate. -1 means before the first. */
export function preceding<T>(points: T[], coordinate: number, at: (point: T) => number) {
  let lo = 0,
    hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (at(points[mid]) <= coordinate) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

export function clipGainAt(
  points: ClipGainPoint[],
  second: number,
  index = preceding(points, second, (p) => p.second),
): number {
  if (index < 0) return points[0]?.gain ?? 1;
  const a = points[index],
    b = points[index + 1];
  if (!b || a.curve === 'hold') return a.gain;
  return a.gain + (b.gain - a.gain) * ((second - a.second) / (b.second - a.second));
}

export function editClipGainPoint(
  points: ClipGainPoint[],
  index: number | null,
  point: ClipGainPoint | null,
  duration: number,
) {
  if (index !== null && (!Number.isInteger(index) || !points[index]))
    throw Error('Select an existing clip volume point.');
  const next = points.filter((_, i) => i !== index);
  if (point) next.push(point);
  return parseClipEnvelope(
    next.sort((a, b) => a.second - b.second),
    duration,
  );
}
