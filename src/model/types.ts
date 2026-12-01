import type { UserInstrument } from './userInstrument';
import type { TableName, WaveFrames } from './wavetable';
import type { ScaleTuning } from './tuning';
import type { Fm4Patch } from './fm4';
export const MACROS = ['heat', 'motion', 'space', 'edge'] as const;
export type Macro = (typeof MACROS)[number];
export const CONTROL_RANGES = {
  cutoff: [45, 18000],
  resonance: [0.1, 16],
  detune: [0, 50],
  mix: [0, 1],
  drive: [0, 1],
  chorus: [0, 1],
  delay: [0, 1],
  reverb: [0, 1],
  lfoDepth: [0, 1],
  volume: [0, 1],
  sub: [0, 1],
  noise: [0, 1],
  filterAmount: [0, 1],
  glide: [0, 1.5],
  fmRatio: [0.25, 12],
  fmIndex: [0, 10],
  wavePosition: [0, 1],
  stringPosition: [0.06, 0.5],
  stringDamping: [0, 1],
  stringDecay: [0.18, 12],
  stringSympathy: [0, 1],
} as const;
export type SoundTarget = keyof typeof CONTROL_RANGES;
export type ControlTarget = SoundTarget | Macro;
export const SOUND_TARGETS = Object.keys(CONTROL_RANGES) as SoundTarget[];
export const CONTROL_TARGETS: ControlTarget[] = [...MACROS, ...SOUND_TARGETS];
export const CONTROL_LABELS: Record<ControlTarget, string> = {
  heat: 'Heat',
  motion: 'Motion',
  space: 'Space',
  edge: 'Edge',
  cutoff: 'Filter cutoff',
  resonance: 'Resonance',
  detune: 'Oscillator detune',
  mix: 'Oscillator mix',
  drive: 'Drive',
  chorus: 'Chorus',
  delay: 'Delay send',
  reverb: 'Reverb send',
  lfoDepth: 'LFO depth',
  volume: 'Synth level',
  sub: 'Sub oscillator',
  noise: 'Noise level',
  filterAmount: 'Filter envelope',
  glide: 'Glide time',
  fmRatio: 'FM frequency ratio',
  fmIndex: 'FM index',
  wavePosition: 'Wavetable position',
  stringPosition: 'String strike position',
  stringDamping: 'String damping',
  stringDecay: 'String decay',
  stringSympathy: 'Sympathetic resonance',
};
export const isControlTarget = (v: unknown): v is ControlTarget =>
  CONTROL_TARGETS.includes(v as ControlTarget);
export type Wave = 'sine' | 'triangle' | 'sawtooth' | 'square';
export const WAVES: Wave[] = ['sine', 'triangle', 'sawtooth', 'square'];
export type OscillatorWave = Wave | 'fm' | 'fm4' | 'wavetable' | 'string';
export const OSCILLATOR_WAVES: OscillatorWave[] = [...WAVES, 'fm', 'fm4', 'wavetable', 'string'];
export const STRING_EXCITERS = ['finger', 'pick', 'hammer'] as const;
export const STRING_DEFAULTS = {
  stringPosition: 0.19,
  stringDamping: 0.42,
  stringDecay: 2.4,
  stringSympathy: 0.15,
} as const;
export function optionalSoundDefault(field: string): number {
  return Object.hasOwn(STRING_DEFAULTS, field)
    ? STRING_DEFAULTS[field as keyof typeof STRING_DEFAULTS]
    : field === 'trimDb'
      ? 0
      : 0.5;
}
export const FM_DEFAULTS = { fmRatio: 2, fmIndex: 2, fmDecay: 0 };
export interface MacroMapping {
  target: SoundTarget;
  min: number;
  max: number;
}
export interface VisualConfig {
  stageView?: 'pitch-map' | 'oscilloscope' | 'spectrum' | 'tuner';
  pitchReference?: number;
  palette: 'spectrum' | 'aurora' | 'ember';
  hueOffset: number;
  pitchHues: number[];
  quality: 'low' | 'medium' | 'high';
  reducedMotion: boolean;
  xTarget: ControlTarget;
  yTarget: ControlTarget;
}
export interface Patch {
  fm4?: Fm4Patch;
  recordedBank?: string;
  userInstrument?: UserInstrument;
  tuning?: ScaleTuning;
  trimDb?: number;
  stringExciter?: (typeof STRING_EXCITERS)[number];
  stringPosition?: number;
  stringDamping?: number;
  stringDecay?: number;
  stringSympathy?: number;
  waveTable?: TableName;
  wavePosition?: number;
  waveFrames?: WaveFrames;
  id: string;
  name: string;
  category: string;
  mode: 'poly' | 'mono';
  glide: number;
  osc1: OscillatorWave;
  osc2: OscillatorWave;
  fmRatio: number;
  fmIndex: number;
  fmDecay: number;
  tune1: number;
  tune2: number;
  detune: number;
  mix: number;
  sub: number;
  noise: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  filterType: 'lowpass' | 'bandpass' | 'highpass';
  cutoff: number;
  resonance: number;
  filterAttack: number;
  filterDecay: number;
  filterSustain: number;
  filterRelease: number;
  filterAmount: number;
  lfoShape: Wave;
  lfoRate: number;
  lfoSync: boolean;
  lfoDivision: number;
  lfoDepth: number;
  lfoTarget: 'pitch' | 'cutoff' | 'amp' | 'wavePosition';
  drive: number;
  chorus: number;
  delay: number;
  delayDivision: number;
  feedback: number;
  reverb: number;
  volume: number;
  velocitySensitivity: number;
  bendRange: number;
  heat: number;
  motion: number;
  space: number;
  edge: number;
  mappings: Record<Macro, MacroMapping>;
  visual: VisualConfig;
}
export const MPE_SLIDE_CENTER = 64 / 127;
export const EXPRESSION_DIMENSIONS = ['pitch', 'pressure', 'slide'] as const;
export type ExpressionDimension = (typeof EXPRESSION_DIMENSIONS)[number];
export type PerformanceEvent =
  | { type: 'noteOn'; id: string; source: string; note: number; velocity: number }
  | { type: 'noteOff'; id: string; source: string; note: number }
  | { type: 'noteExpression'; id: string; source: string; note: number; dimension: ExpressionDimension; value: number }
  | { type: 'zoneExpression'; source: string; note?: undefined; dimension: ExpressionDimension; value: number }
  | {
      [K in 'sustain' | 'bend' | 'mod' | 'pressure']: {
        type: K;
        source: string;
        value: number;
        note?: number;
      };
    }['sustain' | 'bend' | 'mod' | 'pressure']
  | { type: 'automation'; source: string; target: ControlTarget; value: number };

export type ControlEvent = Exclude<PerformanceEvent, { type: 'noteOn' | 'noteOff' }>;
export function expressionKey(e: ControlEvent): string {
  if (e.type === 'noteExpression') return JSON.stringify([e.source,e.type,e.id,e.dimension]);
  if (e.type === 'zoneExpression') return JSON.stringify([e.source,e.type,e.dimension]);
  return JSON.stringify([e.source,e.type,e.type === 'automation' ? e.target : e.note ?? '']);
}
export function neutralValue(e: ControlEvent): number {
  return (e.type === 'noteExpression' || e.type === 'zoneExpression') && e.dimension === 'slide' ? MPE_SLIDE_CENTER : 0;
}
export function needsNote(e: PerformanceEvent): boolean {
  return e.type === 'noteExpression' || (e.type === 'pressure' && e.note !== undefined);
}

export const record = (v: unknown): Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v))
    throw new Error('Expected an object');
  return v as Record<string, unknown>;
};
export function bounded(v: unknown, lo: number, hi: number, label: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi)
    throw new Error('Invalid ' + label);
  return v;
}
export function textField(v: unknown, label: string, max = 96): string {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error('Invalid ' + label);
  return v;
}
export function choice<T extends string>(v: unknown, choices: readonly T[], label: string): T {
  if (!choices.includes(v as T)) throw new Error('Unknown ' + label);
  return v as T;
}
export function bool(v: unknown, label: string): boolean {
  if (typeof v !== 'boolean') throw new Error('Invalid ' + label);
  return v;
}
export function parsePerformanceEvent(input: unknown): PerformanceEvent {
  const raw = record(input);
  // MIDI port IDs can occupy 1,024 characters, with a channel and sequence number
  // appended by the live input path before take capture.
  const maxEventKeyLength = 1152;
  const source = textField(raw.source, 'event source', maxEventKeyLength);
  const type = raw.type;
  function noteNumber() {
    const n = bounded(raw.note, 0, 127, 'MIDI note');
    if (!Number.isInteger(n)) throw new Error('Expected an integer MIDI note');
    return n;
  }
  if (type === 'noteOn' || type === 'noteOff') {
    const id = textField(raw.id, 'note ID', maxEventKeyLength);
    const note = noteNumber();
    return type === 'noteOn'
      ? { type, id, note, source, velocity: bounded(raw.velocity, 0, 1, 'velocity') }
      : { type, id, note, source };
  }
  if (type === 'noteExpression' || type === 'zoneExpression') {
    const dimension = choice(raw.dimension, EXPRESSION_DIMENSIONS, 'expression dimension');
    const value = dimension === 'pitch' ? bounded(raw.value, -96, 96, 'pitch in semitones')
      : bounded(raw.value, 0, 1, dimension);
    return type === 'zoneExpression' ? { type, source, dimension, value }
      : { type, source, dimension, value, id: textField(raw.id, 'note ID', maxEventKeyLength), note: noteNumber() };
  }
  if (type === 'automation') {
    if (!isControlTarget(raw.target)) throw new Error('Unknown automation target');
    return { type, source, target: raw.target, value: bounded(raw.value, 0, 1, 'automation') };
  }
  if (type === 'bend' || type === 'mod' || type === 'pressure' || type === 'sustain') {
    const value = bounded(raw.value, type === 'bend' ? -1 : 0, 1, type);
    return raw.note === undefined
      ? { type, source, value }
      : { type, source, value, note: noteNumber() };
  }
  throw new Error('Unknown performance event');
}
export function getControl(p: Patch, target: ControlTarget): number {
  if (MACROS.includes(target as Macro)) return p[target] ?? 0.5;
  const [lo, hi] = CONTROL_RANGES[target as SoundTarget];
  const raw = p[target] ?? optionalSoundDefault(target);
  return target === 'cutoff' ? Math.log(raw / lo) / Math.log(hi / lo) : (raw - lo) / (hi - lo);
}
export function setControl(p: Patch, target: ControlTarget, value: number): Patch {
  if (!Number.isFinite(value)) return p;
  const v = Math.min(1, Math.max(0, value));
  if (MACROS.includes(target as Macro)) {
    const m = p.mappings[target as Macro];
    return { ...setControl(p, m.target, m.min + v * (m.max - m.min)), [target]: v };
  }
  const [lo, hi] = CONTROL_RANGES[target as SoundTarget];
  const next = { ...p, [target]: target === 'cutoff' ? lo * (hi / lo) ** v : lo + (hi - lo) * v };
  // A hardware CC, the XY pad and several macros may address the same control.
  // Keep pickup values and knob positions aligned with the audible parameter.
  for (const macro of MACROS) {
    const m = p.mappings[macro];
    if (m.target === target && m.max !== m.min) {
      next[macro] = Math.max(0, Math.min(1, (v - m.min) / (m.max - m.min)));
    }
  }
  return next;
}

// HTTPS exposes randomUUID. Local record identifiers also work on insecure
// origins, where the instrument can still manage and transfer saved projects.
export function newId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
  );
}
