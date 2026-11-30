import { bool, bounded, record } from '../model/types';

export const EQ_TYPES = {
  peaking: 'Bell',
  lowshelf: 'Low shelf',
  highshelf: 'High shelf',
  highpass: 'High-pass',
  lowpass: 'Low-pass',
  notch: 'Notch',
  bandpass: 'Band-pass',
} as const;
export type EqType = keyof typeof EQ_TYPES;
export interface EqBand {
  type: EqType;
  frequency: number;
  gain: number;
  q: number;
  enabled: boolean;
}
export const MAX_EQ_BANDS = 8;
export const initialBand: Readonly<EqBand> = {
  type: 'peaking',
  frequency: 1000,
  gain: 0,
  q: 1,
  enabled: true,
};
export const usesGain = (type: EqType) =>
  type === 'peaking' || type === 'lowshelf' || type === 'highshelf';
export const usesQ = (type: EqType) => type !== 'lowshelf' && type !== 'highshelf';
export function parseEqBands(raw: unknown): EqBand[] {
  if (!Array.isArray(raw) || raw.length > MAX_EQ_BANDS)
    throw Error('A channel supports up to eight parametric EQ bands.');
  return raw.map((value) => {
    const band = record(value);
    if (typeof band.type !== 'string' || !Object.hasOwn(EQ_TYPES, band.type))
      throw Error('Choose a supported EQ filter type.');
    return {
      type: band.type as EqType,
      frequency: bounded(band.frequency, 20, 20000, 'EQ frequency'),
      gain: bounded(band.gain, -24, 24, 'EQ gain'),
      q: bounded(band.q, 0.1, 24, 'EQ Q'),
      enabled: bool(band.enabled, 'EQ band enabled'),
    };
  });
}
// The UI uses conventional Q for every resonant band. Web Audio's low/high-pass Q AudioParam is in dB.
export function parametricQ(type: EqType, q: number) {
  return type === 'lowpass' || type === 'highpass' ? 20 * Math.log10(q) : q;
}
export function eqFrequency(frequency: number, rate: number) {
  return Math.min(frequency, rate * 0.499);
}

type Coefficients = [number, number, number, number, number, number];
// Web Audio biquad transfer functions, normalized during response evaluation.
function coefficients(band: EqBand, rate: number): Coefficients {
  const w = (2 * Math.PI * eqFrequency(band.frequency, rate)) / rate,
    c = Math.cos(w),
    s = Math.sin(w);
  const a = s / (2 * band.q),
    A = 10 ** (band.gain / 40);
  switch (band.type) {
    case 'peaking':
      return [1 + a * A, -2 * c, 1 - a * A, 1 + a / A, -2 * c, 1 - a / A];
    case 'lowpass':
      return [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a];
    case 'highpass':
      return [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a];
    case 'bandpass':
      return [a, 0, -a, 1 + a, -2 * c, 1 - a];
    case 'notch':
      return [1, -2 * c, 1, 1 + a, -2 * c, 1 - a];
    case 'lowshelf': {
      const k = Math.sqrt(2 * A) * s;
      return [
        A * (A + 1 - (A - 1) * c + k),
        2 * A * (A - 1 - (A + 1) * c),
        A * (A + 1 - (A - 1) * c - k),
        A + 1 + (A - 1) * c + k,
        -2 * (A - 1 + (A + 1) * c),
        A + 1 + (A - 1) * c - k,
      ];
    }
    case 'highshelf': {
      const k = Math.sqrt(2 * A) * s;
      return [
        A * (A + 1 + (A - 1) * c + k),
        -2 * A * (A - 1 + (A + 1) * c),
        A * (A + 1 + (A - 1) * c - k),
        A + 1 - (A - 1) * c + k,
        2 * (A - 1 - (A + 1) * c),
        A + 1 - (A - 1) * c - k,
      ];
    }
  }
}
export function eqResponse(bands: EqBand[], frequencies: number[], rate: number) {
  const filters = bands.filter((b) => b.enabled).map((b) => coefficients(b, rate));
  return frequencies.map((hz) => {
    const w = (2 * Math.PI * hz) / rate,
      c = Math.cos(w),
      s = Math.sin(w),
      c2 = Math.cos(2 * w),
      s2 = Math.sin(2 * w);
    let db = 0;
    for (const [b0, b1, b2, a0, a1, a2] of filters) {
      const n = (b0 + b1 * c + b2 * c2) ** 2 + (b1 * s + b2 * s2) ** 2;
      const d = (a0 + a1 * c + a2 * c2) ** 2 + (a1 * s + a2 * s2) ** 2;
      db += 10 * Math.log10(Math.max(1e-30, n) / Math.max(1e-30, d));
    }
    return db;
  });
}
