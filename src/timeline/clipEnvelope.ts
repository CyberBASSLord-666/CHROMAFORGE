/** Breakpoints use seconds in the original recording, including after trims and warps. */
export interface ClipBreakpoint {
  second: number;
  curve: 'linear' | 'hold';
}
export interface ClipGainPoint extends ClipBreakpoint {
  gain: number;
}
export interface ClipPanPoint extends ClipBreakpoint {
  pan: number;
}
export const MAX_CLIP_ENVELOPE_POINTS = 128;
export const MAX_TIMELINE_ENVELOPE_POINTS = 32768;

function parsePoints<T extends ClipBreakpoint>(
  value: unknown,
  duration: number,
  label: string,
  make: (coordinates: ClipBreakpoint, point: Record<string, unknown>) => T,
): T[] {
  if (!Array.isArray(value) || value.length > MAX_CLIP_ENVELOPE_POINTS)
    throw Error(
      'A clip ' + label + ' envelope can contain up to ' + MAX_CLIP_ENVELOPE_POINTS + ' points.',
    );
  let previous = -1;
  return value.map((point) => {
    if (!point || typeof point !== 'object') throw Error('Invalid clip ' + label + ' point.');
    const { second, curve } = point;
    if (!Number.isFinite(second) || second < 0 || second > duration || second <= previous)
      throw Error(
        'Clip ' +
          label +
          ' points need distinct, increasing positions inside the source recording.',
      );
    if (curve !== 'linear' && curve !== 'hold') throw Error('Choose a linear or hold curve.');
    previous = second;
    return make({ second, curve }, point);
  });
}

export function parseClipEnvelope(value: unknown, duration: number) {
  return parsePoints(value, duration, 'volume', ({ second, curve }, { gain }) => {
    if (typeof gain !== 'number' || !Number.isFinite(gain) || gain < 0 || gain > 2)
      throw Error('Clip volume must be between 0 and 200 percent.');
    return { second, gain, curve };
  });
}

export function parseClipPanEnvelope(value: unknown, duration: number) {
  return parsePoints(value, duration, 'pan', ({ second, curve }, { pan }) => {
    if (typeof pan !== 'number' || !Number.isFinite(pan) || pan < -1 || pan > 1)
      throw Error('Clip pan must be between -100% (left) and +100% (right).');
    return { second, pan, curve };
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

export function envelopeValue<T extends ClipBreakpoint>(
  points: T[],
  second: number,
  value: (p: T) => number,
  fallback: number,
  index = preceding(points, second, (p) => p.second),
) {
  if (index < 0) return points.length ? value(points[0]) : fallback;
  const a = points[index],
    b = points[index + 1],
    start = value(a);
  if (!b || a.curve === 'hold') return start;
  return start + (value(b) - start) * ((second - a.second) / (b.second - a.second));
}

const gainValue = (p: ClipGainPoint) => p.gain;
const panValue = (p: ClipPanPoint) => p.pan;
export function clipGainAt(points: ClipGainPoint[], second: number, index?: number) {
  return envelopeValue(points, second, gainValue, 1, index);
}
export function clipPanAt(points: ClipPanPoint[], second: number, index?: number) {
  return envelopeValue(points, second, panValue, 0, index);
}

export function editEnvelopePoint<T extends ClipBreakpoint>(
  points: T[],
  index: number | null,
  point: T | null,
) {
  if (index !== null && (!Number.isInteger(index) || !points[index]))
    throw Error('Select an existing clip envelope point.');
  const next = points.filter((_, i) => i !== index);
  if (point) next.push(point);
  return next.sort((a, b) => a.second - b.second);
}

export function editClipGainPoint(
  points: ClipGainPoint[],
  index: number | null,
  point: ClipGainPoint | null,
  duration: number,
) {
  return parseClipEnvelope(editEnvelopePoint(points, index, point), duration);
}

export function editClipPanPoint(
  points: ClipPanPoint[],
  index: number | null,
  point: ClipPanPoint | null,
  duration: number,
) {
  return parseClipPanEnvelope(editEnvelopePoint(points, index, point), duration);
}
