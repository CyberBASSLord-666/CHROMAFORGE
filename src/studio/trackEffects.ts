import { bool, bounded, choice, newId, record, textField } from '../model/types';

interface EffectBase {
  id: string;
  enabled: boolean;
}
export interface FilterEffect extends EffectBase {
  kind: 'filter';
  type: 'lowpass' | 'highpass' | 'bandpass' | 'notch';
  frequency: number;
  q: number;
}
export interface MotionEffect extends EffectBase {
  kind: 'motion';
  mode: 'pan' | 'tremolo';
  shape: 'sine' | 'triangle';
  sync: boolean;
  beats: number;
  rate: number;
  depth: number;
  phase: number;
}
export interface SaturationEffect extends EffectBase {
  kind: 'saturation';
  drive: number;
  mix: number;
  output: number;
}
export type TrackEffect = FilterEffect | MotionEffect | SaturationEffect;
export type TrackEffectKind = TrackEffect['kind'];
export const MAX_TRACK_EFFECTS = 8;
export const MOTION_BEATS = [0.25, 0.5, 1, 2, 4, 8, 16] as const;
export const EFFECT_NAMES: Record<TrackEffectKind, string> = {
  filter: 'Resonant filter', motion: 'Auto pan / tremolo', saturation: 'Soft saturation',
};
export function newTrackEffect(kind: TrackEffectKind): TrackEffect {
  const base = { id: newId(), enabled: true };
  switch (kind) {
    case 'filter': return { ...base, kind, type: 'lowpass', frequency: 4000, q: Math.SQRT1_2 };
    case 'motion': return { ...base, kind, mode: 'pan', shape: 'sine', sync: true,
      beats: 4, rate: 1, depth: 0.7, phase: 0 };
    case 'saturation': return { ...base, kind, drive: 6, mix: 0.5, output: -3 };
  }
}
export function parseTrackEffects(raw: unknown): TrackEffect[] {
  if (!Array.isArray(raw) || raw.length > MAX_TRACK_EFFECTS)
    throw Error('Use up to eight effects on each Studio track.');
  const ids = new Set<string>();
  return raw.map((value): TrackEffect => {
    const e = record(value), id = textField(e.id, 'track effect ID', 96);
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || ids.has(id) || Object.hasOwn(Object.prototype, id))
      throw Error('Track effect IDs must be unique.');
    ids.add(id);
    const base = { id, enabled: bool(e.enabled, 'track effect bypass') };
    switch (e.kind) {
      case 'filter': return { ...base, kind: 'filter',
        type: choice(e.type, ['lowpass', 'highpass', 'bandpass', 'notch'], 'filter type'),
        frequency: bounded(e.frequency, 20, 20000, 'filter frequency'),
        q: bounded(e.q, 0.1, 12, 'filter resonance') };
      case 'motion': {
        const beats = bounded(e.beats, 0.25, 16, 'motion division');
        if (!(MOTION_BEATS as readonly number[]).includes(beats)) throw Error('Invalid motion division.');
        return { ...base, kind: 'motion',
          mode: choice(e.mode, ['pan', 'tremolo'], 'motion mode'),
          shape: choice(e.shape, ['sine', 'triangle'], 'motion shape'),
          sync: bool(e.sync, 'motion tempo sync'), beats,
          rate: bounded(e.rate, 0.05, 12, 'motion rate'),
          depth: bounded(e.depth, 0, 1, 'motion depth'),
          phase: bounded(e.phase, 0, 360, 'motion phase') };
      }
      case 'saturation': return { ...base, kind: 'saturation',
        drive: bounded(e.drive, 0, 36, 'saturation drive'),
        mix: bounded(e.mix, 0, 1, 'saturation mix'),
        output: bounded(e.output, -24, 6, 'saturation output') };
      default: throw Error('Unknown Studio track effect.');
    }
  });
}

/** All motion is phase-referenced to song beat or song seconds, including range exports. */
export function motionValue(effect: MotionEffect, beat: number, seconds: number): number {
  if (effect.depth === 0) return effect.mode === 'pan' ? 0 : 1;
  const cycles = (effect.sync ? beat / effect.beats : seconds * effect.rate) + effect.phase / 360;
  const phase = cycles - Math.floor(cycles);
  const wave = effect.shape === 'sine' ? Math.sin(2 * Math.PI * phase)
    : 1 - 4 * Math.abs(((phase + 0.25) % 1) - 0.5);
  return effect.mode === 'pan' ? wave * effect.depth : 1 - effect.depth / 2 + wave * effect.depth / 2;
}
