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
export interface DelayEffect extends EffectBase {
  kind: 'delay'; sync: boolean; beats: number; time: number; feedback: number; damping: number; mix: number;
}
export interface ChorusEffect extends EffectBase {
  kind: 'chorus'; rate: number; depth: number; delay: number; feedback: number; phase: number; mix: number;
}
export interface ReverbEffect extends EffectBase {
  kind: 'reverb'; decay: number; predelay: number; damping: number; diffusion: number; mix: number;
}
export interface CompressorEffect extends EffectBase {
  kind: 'compressor'; threshold: number; ratio: number; knee: number; attack: number; release: number; makeup: number;
}
export interface GateEffect extends EffectBase {
  kind: 'gate'; threshold: number; hysteresis: number; attack: number; hold: number; release: number; range: number;
}
export interface EffectChain {
  id: string; name: string; enabled: boolean; gain: number; pan: number; effects: TrackEffect[];
}
export const RACK_MACRO_KEYS = ['macro1', 'macro2', 'macro3', 'macro4', 'macro5', 'macro6', 'macro7', 'macro8'] as const;
export type RackMacroKey = (typeof RACK_MACRO_KEYS)[number];
export interface RackMacroMapping { effectId: string; key: string; min: number; max: number }
export interface RackMacro { key: RackMacroKey; name: string; mappings: RackMacroMapping[] }
export interface RackVariation { id: string; name: string; values: Record<RackMacroKey, number> }
export interface RackEffect extends EffectBase, Partial<Record<RackMacroKey, number>> {
  kind: 'rack'; mix: number; output: number; chains: EffectChain[];
  macros?: RackMacro[]; variations?: RackVariation[];
}
const defaultRackMacros = Object.fromEntries(RACK_MACRO_KEYS.map(key => [key, 0.5])) as Record<RackMacroKey, number>;
export type TrackEffect = FilterEffect | MotionEffect | SaturationEffect | DelayEffect | ChorusEffect |
  ReverbEffect | CompressorEffect | GateEffect | RackEffect;
export type TrackEffectKind = TrackEffect['kind'];
export const MAX_TRACK_EFFECTS = 8;
export const MAX_RACK_CHAINS = 8;
export const MAX_EFFECT_DEPTH = 4;
export const MAX_EFFECT_UNITS = 64;
export const MOTION_BEATS = [0.25, 0.5, 1, 2, 4, 8, 16] as const;
export const DELAY_BEATS = [0.125, 0.25, 0.375, 0.5, 0.75, 1, 1.5, 2, 3, 4, 8] as const;
export const EFFECT_NAMES: Record<TrackEffectKind, string> = {
  filter: 'Resonant filter', motion: 'Auto pan / tremolo', saturation: 'Soft saturation',
  delay: 'Stereo delay', chorus: 'Stereo chorus', reverb: 'Algorithmic room',
  compressor: 'Compressor', gate: 'Noise gate', rack: 'Parallel effect rack',
};
export const effectKinds = Object.keys(EFFECT_NAMES) as TrackEffectKind[];

export interface EffectParameterDescriptor {
  key: string; label: string; min: number; max: number; step: number; unit: string;
  factor?: number; scale?: 'linear' | 'log'; values?: readonly number[];
}
function parameter(key: string, label: string, min: number, max: number, step: number, unit = '',
  extra: Pick<EffectParameterDescriptor, 'factor' | 'scale' | 'values'> = {}): EffectParameterDescriptor {
  return { key, label, min, max, step, unit, ...extra };
}
const mixParameter = parameter('mix', 'Dry/wet', 0, 1, 0.01, '%', { factor: 100 });
/** Real units are shared by the editor, file validator, song envelopes, and DSP.
 * Enums and bypass switches are structural edits, not interpolated parameters. */
export const effectControlDefinitions: Record<TrackEffectKind, readonly EffectParameterDescriptor[]> = {
  filter: [parameter('frequency', 'Filter frequency', 20, 20000, 1, 'Hz', { scale: 'log' }),
    parameter('q', 'Filter resonance', 0.1, 12, 0.01, 'Q', { scale: 'log' })],
  motion: [parameter('beats', 'Motion cycle', 0.25, 16, 0.25, 'beats', { values: MOTION_BEATS }),
    parameter('rate', 'Motion rate', 0.05, 12, 0.01, 'Hz', { scale: 'log' }),
    parameter('depth', 'Motion depth', 0, 1, 0.01, '%', { factor: 100 }),
    parameter('phase', 'Motion phase', 0, 360, 1, '°')],
  saturation: [parameter('drive', 'Saturation drive', 0, 36, 0.1, 'dB'), mixParameter,
    parameter('output', 'Saturation output', -24, 6, 0.1, 'dB')],
  delay: [parameter('beats', 'Delay division', 0.125, 8, 0.125, 'beats', { values: DELAY_BEATS }),
    parameter('time', 'Delay time', 1, 4000, 1, 'ms', { scale: 'log' }),
    parameter('feedback', 'Delay feedback', 0, 0.95, 0.01, '%', { factor: 100 }),
    parameter('damping', 'Delay high cut', 80, 20000, 1, 'Hz', { scale: 'log' }), mixParameter],
  chorus: [parameter('rate', 'Chorus rate', 0.05, 10, 0.01, 'Hz', { scale: 'log' }),
    parameter('depth', 'Chorus depth', 0, 1, 0.01, '%', { factor: 100 }),
    parameter('delay', 'Chorus delay', 5, 30, 0.1, 'ms'),
    parameter('feedback', 'Chorus feedback', -0.85, 0.85, 0.01, '%', { factor: 100 }),
    parameter('phase', 'Chorus stereo phase', 0, 360, 1, '°'), mixParameter],
  reverb: [parameter('decay', 'Room decay', 0.2, 12, 0.01, 's', { scale: 'log' }),
    parameter('predelay', 'Room pre-delay', 0, 200, 1, 'ms'),
    parameter('damping', 'Room high cut', 200, 18000, 1, 'Hz', { scale: 'log' }),
    parameter('diffusion', 'Room diffusion', 0, 0.85, 0.01, '%', { factor: 100 }), mixParameter],
  compressor: [parameter('threshold', 'Compressor threshold', -60, 0, 0.1, 'dB'),
    parameter('ratio', 'Compressor ratio', 1, 20, 0.1, ':1'),
    parameter('knee', 'Compressor knee', 0, 40, 0.1, 'dB'),
    parameter('attack', 'Compressor attack', 0.1, 200, 0.1, 'ms', { scale: 'log' }),
    parameter('release', 'Compressor release', 5, 2000, 1, 'ms', { scale: 'log' }),
    parameter('makeup', 'Compressor makeup', -24, 24, 0.1, 'dB')],
  gate: [parameter('threshold', 'Gate threshold', -80, 0, 0.1, 'dB'),
    parameter('hysteresis', 'Gate hysteresis', 0, 24, 0.1, 'dB'),
    parameter('attack', 'Gate attack', 0.1, 100, 0.1, 'ms', { scale: 'log' }),
    parameter('hold', 'Gate hold', 0, 500, 1, 'ms'),
    parameter('release', 'Gate release', 5, 1500, 1, 'ms', { scale: 'log' }),
    parameter('range', 'Gate attenuation', 0, 80, 0.1, 'dB')],
  rack: [mixParameter, parameter('output', 'Rack output', -48, 12, 0.1, 'dB'),
    ...RACK_MACRO_KEYS.map((key, i) => parameter(key, 'Rack macro ' + (i + 1), 0, 1, 0.01, '%', { factor: 100 }))],
};
export const chainControlDefinitions = [parameter('gain', 'Chain level', 0, 2, 0.01, '%', { factor: 100 }),
  parameter('pan', 'Chain pan', -1, 1, 0.01, '')] as const;
export const effectParameterDescriptors = (effect: TrackEffect) => effectControlDefinitions[effect.kind];
export function getEffectParameter(effect: TrackEffect, key: string): number | undefined {
  if (effect.kind === 'rack' && (RACK_MACRO_KEYS as readonly string[]).includes(key)) return effect[key as RackMacroKey] ?? 0.5;
  return effectParameterDescriptors(effect).some(p => p.key === key)
    ? (effect as unknown as Record<string, number>)[key] : undefined;
}
export function boundEffectParameter(definition: EffectParameterDescriptor, value: number) {
  if (!Number.isFinite(value)) throw Error('Use a finite ' + definition.label.toLowerCase() + '.');
  const clamped = Math.max(definition.min, Math.min(definition.max, value));
  return definition.values?.reduce((best, current) => Math.abs(current - clamped) < Math.abs(best - clamped)
    ? current : best) ?? clamped;
}
export function setEffectParameter(effect: TrackEffect, key: string, value: number): TrackEffect {
  const definition = effectParameterDescriptors(effect).find(p => p.key === key);
  if (!definition) throw Error('Unknown effect parameter.');
  return { ...effect, [key]: boundEffectParameter(definition, value) } as TrackEffect;
}
export function newEffectChain(name = 'Chain', gain = 1): EffectChain {
  return { id: newId(), name, enabled: true, gain, pan: 0, effects: [] };
}
export function defaultTrackEffect<K extends TrackEffectKind>(kind: K, id: string): Extract<TrackEffect, { kind: K }> {
  const base = { id, enabled: true };
  let effect: TrackEffect;
  switch (kind) {
    case 'filter': effect = { ...base, kind, type: 'lowpass', frequency: 4000, q: Math.SQRT1_2 }; break;
    case 'motion': effect = { ...base, kind, mode: 'pan', shape: 'sine', sync: true,
      beats: 4, rate: 1, depth: 0.7, phase: 0 }; break;
    case 'saturation': effect = { ...base, kind, drive: 6, mix: 0.5, output: -3 }; break;
    case 'delay': effect = { ...base, kind, sync: true, beats: 0.75, time: 375, feedback: 0.35, damping: 6000, mix: 0.25 }; break;
    case 'chorus': effect = { ...base, kind, rate: 0.8, depth: 0.5, delay: 12, feedback: 0.15, phase: 180, mix: 0.35 }; break;
    case 'reverb': effect = { ...base, kind, decay: 1.8, predelay: 12, damping: 6000, diffusion: 0.65, mix: 0.25 }; break;
    case 'compressor': effect = { ...base, kind, threshold: -18, ratio: 4, knee: 10, attack: 10, release: 180, makeup: 0 }; break;
    case 'gate': effect = { ...base, kind, threshold: -45, hysteresis: 6, attack: 2, hold: 40, release: 120, range: 80 }; break;
    case 'rack': effect = { ...base, kind, mix: 1, output: 0, ...defaultRackMacros,
      chains: [newEffectChain('Chain A', 0.5), newEffectChain('Chain B', 0.5)] }; break;
    default: throw Error('Unknown effect type.');
  }
  return effect as Extract<TrackEffect, { kind: K }>;
}
export const newTrackEffect = <K extends TrackEffectKind>(kind: K) => defaultTrackEffect(kind, newId());

export function parseTrackEffects(raw: unknown): TrackEffect[] {
  const ids = new Set<string>();
  let count = 0;
  const identity = (raw: unknown) => {
    const id = textField(raw, 'effect or chain ID', 96);
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || ids.has(id) || Object.hasOwn(Object.prototype, id))
      throw Error('Effect and chain IDs must be unique throughout this graph.');
    ids.add(id);
    return id;
  };
  const parse = (raw: unknown, depth: number): TrackEffect[] => {
    if (!Array.isArray(raw) || raw.length > MAX_TRACK_EFFECTS)
      throw Error('Use up to eight effects in each serial chain.');
    return raw.map((value): TrackEffect => {
    if (++count > MAX_EFFECT_UNITS) throw Error('An effect graph supports up to 64 devices.');
    const e = record(value), id = identity(e.id);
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
      case 'rack': {
        if (depth >= MAX_EFFECT_DEPTH) throw Error('Nest effect racks no more than four levels deep.');
        if (!Array.isArray(e.chains) || !e.chains.length || e.chains.length > MAX_RACK_CHAINS)
          throw Error('An effect rack needs one to eight chains.');
        let macros: RackMacro[] | undefined, variations: RackVariation[] | undefined;
        if (e.macros !== undefined) {
          if (!Array.isArray(e.macros) || e.macros.length > RACK_MACRO_KEYS.length) throw Error('Use up to eight rack macros.');
          const keys = new Set<string>();
          macros = e.macros.map(value => {
            const m = record(value), key = choice(m.key, [...RACK_MACRO_KEYS], 'rack macro');
            if (keys.has(key)) throw Error('Each rack macro needs a distinct key.'); keys.add(key);
            if (!Array.isArray(m.mappings) || m.mappings.length > 32) throw Error('Map a macro to at most 32 parameters.');
            return { key, name: textField(m.name, 'macro name', 64), mappings: m.mappings.map(value => {
              const mapping = record(value);
              return { effectId: textField(mapping.effectId, 'mapped device ID', 96), key: textField(mapping.key, 'mapped parameter', 64),
                min: bounded(mapping.min, -1e6, 1e6, 'mapping minimum'), max: bounded(mapping.max, -1e6, 1e6, 'mapping maximum') };
            }) };
          });
        }
        if (e.variations !== undefined) {
          if (!Array.isArray(e.variations) || e.variations.length > 32) throw Error('Save up to 32 rack variations.');
          variations = e.variations.map(value => {
            const variation = record(value), values = record(variation.values);
            return { id: identity(variation.id), name: textField(variation.name, 'variation name', 64),
              values: Object.fromEntries(RACK_MACRO_KEYS.map(key => [key, bounded(values[key], 0, 1, 'variation macro value')])) as Record<RackMacroKey, number> };
          });
        }
        return { ...base, kind: 'rack', mix: bounded(e.mix, 0, 1, 'rack mix'),
          output: bounded(e.output, -48, 12, 'rack output'),
          ...Object.fromEntries(RACK_MACRO_KEYS.filter(key => e[key] !== undefined).map(key => [key, bounded(e[key], 0, 1, 'rack macro value')])),
          ...(macros?.length ? { macros } : {}), ...(variations?.length ? { variations } : {}),
          chains: e.chains.map(value => {
            const c = record(value), id = identity(c.id);
            return { id, name: textField(c.name, 'chain name', 64), enabled: bool(c.enabled, 'chain bypass'),
              gain: bounded(c.gain, 0, 2, 'chain level'), pan: bounded(c.pan, -1, 1, 'chain pan'),
              effects: parse(c.effects, depth + 1) };
          }) };
      }
      case 'delay': case 'chorus': case 'reverb': case 'compressor': case 'gate': {
        const kind = e.kind;
        const numeric = Object.fromEntries(effectControlDefinitions[kind].map(d => {
          const value = bounded(e[d.key], d.min, d.max, d.label.toLowerCase());
          if (d.values && !d.values.includes(value)) throw Error('Choose a supported ' + d.label.toLowerCase() + '.');
          return [d.key, value];
        }));
        return { ...base, kind, ...numeric, ...(kind === 'delay' ? { sync: bool(e.sync, 'delay tempo sync') } : {}) } as TrackEffect;
      }
      default: throw Error('Unknown Studio track effect.');
    }
    });
  };
  const parsed = parse(raw, 0);
  validateEffectMacros(parsed);
  return parsed;
}

export function findTrackEffect(effects: readonly TrackEffect[], id: string): TrackEffect | undefined {
  for (const effect of effects) {
    if (effect.id === id) return effect;
    if (effect.kind === 'rack') for (const chain of effect.chains) {
      const found = findTrackEffect(chain.effects, id);
      if (found) return found;
    }
  }
}
export function findEffectChain(effects: readonly TrackEffect[], id: string): EffectChain | undefined {
  for (const effect of effects) if (effect.kind === 'rack') for (const chain of effect.chains) {
    if (chain.id === id) return chain;
    const found = findEffectChain(chain.effects, id);
    if (found) return found;
  }
}
export function updateTrackEffect(effects: readonly TrackEffect[], id: string,
  update: (effect: TrackEffect) => TrackEffect): TrackEffect[] {
  return effects.map(effect => effect.id === id ? update(effect) : effect.kind === 'rack'
    ? { ...effect, chains: effect.chains.map(chain => ({ ...chain, effects: updateTrackEffect(chain.effects, id, update) })) }
    : effect);
}
export function countTrackEffects(effects: readonly TrackEffect[]): number {
  return effects.reduce((count, effect) => count + 1 + (effect.kind === 'rack'
    ? effect.chains.reduce((sum, chain) => sum + countTrackEffects(chain.effects), 0) : 0), 0);
}

export function rackTargets(rack: RackEffect): { id: string; name: string; definition: EffectParameterDescriptor }[] {
  const targets: ReturnType<typeof rackTargets> = [];
  const visit = (effects: readonly TrackEffect[], path: string) => {
    for (const [index, effect] of effects.entries()) {
      const name = path + ' / ' + (index + 1) + ' · ' + EFFECT_NAMES[effect.kind];
      for (const definition of effectParameterDescriptors(effect)) targets.push({ id: effect.id, name, definition });
      if (effect.kind === 'rack') for (const [chainIndex, chain] of effect.chains.entries()) {
        const path = name + ' / Branch ' + (chainIndex + 1) + ' · ' + chain.name;
        for (const definition of chainControlDefinitions) targets.push({ id: chain.id, name: path, definition });
        visit(chain.effects, path);
      }
    }
  };
  for (const [index, chain] of rack.chains.entries()) {
    const name = 'Branch ' + (index + 1) + ' · ' + chain.name;
    for (const definition of chainControlDefinitions) targets.push({ id: chain.id, name, definition });
    visit(chain.effects, name);
  }
  return targets;
}
export interface MacroOwner { rackId: string; macroKey: RackMacroKey; macroName: string; mapping: RackMacroMapping }
export function effectMacroOwners(effects: readonly TrackEffect[]): MacroOwner[] {
  const owners: MacroOwner[] = [];
  for (const effect of effects) if (effect.kind === 'rack') {
    for (const macro of effect.macros ?? []) for (const mapping of macro.mappings)
      owners.push({ rackId: effect.id, macroKey: macro.key, macroName: macro.name, mapping });
    for (const chain of effect.chains) owners.push(...effectMacroOwners(chain.effects));
  }
  return owners;
}
function validateEffectMacros(effects: readonly TrackEffect[]) {
  const owners = new Set<string>();
  const visit = (effects: readonly TrackEffect[]) => {
    for (const effect of effects) if (effect.kind === 'rack') {
      const targets = rackTargets(effect);
      for (const macro of effect.macros ?? []) for (const mapping of macro.mappings) {
        const key = mapping.effectId + '/' + mapping.key;
        if (owners.has(key)) throw Error('Each parameter can be controlled by only one rack macro.'); owners.add(key);
        const target = targets.find(t => t.id === mapping.effectId && t.definition.key === mapping.key);
        if (!target) throw Error('A macro must map a parameter inside its rack; ancestor mappings and cycles are not allowed.');
        bounded(mapping.min, target.definition.min, target.definition.max, 'mapping minimum');
        bounded(mapping.max, target.definition.min, target.definition.max, 'mapping maximum');
      }
      for (const chain of effect.chains) visit(chain.effects);
    }
  };
  visit(effects);
}
/** Deleting a device deliberately removes its mappings. Imported files remain strict. */
export function pruneEffectMappings(effects: readonly TrackEffect[]): TrackEffect[] {
  return effects.map(effect => {
    if (effect.kind !== 'rack') return effect;
    const chains = effect.chains.map(chain => ({ ...chain, effects: pruneEffectMappings(chain.effects) }));
    const targets = rackTargets({ ...effect, chains });
    const macros = effect.macros?.map(macro => ({ ...macro, mappings: macro.mappings.filter(mapping =>
      targets.some(target => target.id === mapping.effectId && target.definition.key === mapping.key)) }));
    return { ...effect, chains, ...(macros ? { macros } : {}) };
  });
}
/** Resolve saved macro positions into a derived graph. Source settings and IDs
 * remain untouched; nested macros see values mapped by their parent first. */
export function effectiveTrackEffects(effects: readonly TrackEffect[], overridden?: (effectId: string, key: string) => boolean): TrackEffect[] {
  const visit = (effects: readonly TrackEffect[], values: ReadonlyMap<string, number>): TrackEffect[] => effects.map(source => {
    const numeric = Object.fromEntries(effectParameterDescriptors(source).flatMap(p => {
      const value = values.get(source.id + '/' + p.key); return value === undefined ? [] : [[p.key, value]];
    }));
    const effect = { ...source, ...numeric } as TrackEffect;
    if (effect.kind !== 'rack') return effect;
    const mapped = new Map(values);
    for (const macro of effect.macros ?? []) for (const mapping of macro.mappings)
      if (!overridden?.(mapping.effectId, mapping.key)) mapped.set(mapping.effectId + '/' + mapping.key,
        mapping.min + (mapping.max - mapping.min) * (effect[macro.key] ?? 0.5));
    return { ...effect, chains: effect.chains.map(chain => ({ ...chain,
      gain: mapped.get(chain.id + '/gain') ?? chain.gain, pan: mapped.get(chain.id + '/pan') ?? chain.pan,
      effects: visit(chain.effects, mapped) })) };
  });
  return visit(effects, new Map());
}
export function captureRackVariation(rack: RackEffect, name: string): RackVariation {
  return { id: newId(), name: name.trim().slice(0, 64) || 'Variation',
    values: Object.fromEntries(RACK_MACRO_KEYS.map(key => [key, rack[key] ?? 0.5])) as Record<RackMacroKey, number> };
}
export function recallRackVariation(rack: RackEffect, id: string): RackEffect {
  const variation = rack.variations?.find(v => v.id === id);
  if (!variation) throw Error('Choose an existing rack variation.');
  return { ...rack, ...variation.values };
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
