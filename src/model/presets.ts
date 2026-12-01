import { parseUserInstrument, userInstrumentId } from './userInstrument';
import { RECORDED_BANKS, recordedBankInfo } from './recorded';
import { parseTuning } from './tuning';
import { parseFm4 } from './fm4';
import {
  bool,
  bounded,
  choice,
  CONTROL_RANGES,
  CONTROL_TARGETS,
  getControl,
  MACROS,
  record,
  SOUND_TARGETS,
  textField,
  WAVES,
  OSCILLATOR_WAVES,
  STRING_DEFAULTS,
  STRING_EXCITERS,
  FM_DEFAULTS,
} from './types';
import type { Macro, MacroMapping, Patch, VisualConfig } from './types';
import { BANKS, ROLES, type Role } from './banks/families';
import { ARTICULATIONS, ROLE_SETTINGS } from './banks/articulations';
import { ELECTRIC_BANKS } from './banks/electric';
import { ENSEMBLE_BANKS } from './banks/ensemble';
import { KEYBOARD_BANKS } from './banks/keyboards';
import { MOTION_BANKS } from './banks/motion';
import { STRING_WORKSHOP } from './banks/strings';
import { PLAYING_STYLES } from './banks/playingStyles';
import { EXPANSION_TRIMS } from './banks/expansionTrims';
import { TABLE_NAMES, parseWaveFrames } from './wavetable';
import { VOLUMES } from './banks/trims';
export { ROLES } from './banks/families';

export const DEFAULT_VISUAL: VisualConfig = {
  palette: 'spectrum',
  hueOffset: 0,
  pitchHues: [328, 355, 19, 40, 56, 88, 140, 166, 188, 218, 253, 289],
  quality: 'high',
  reducedMotion: false,
  xTarget: 'cutoff',
  yTarget: 'resonance',
};
const BASE: Patch = {
  ...FM_DEFAULTS,
  id: 'factory-prism-current',
  name: 'Prism Current',
  category: 'Motion Pad',
  mode: 'poly',
  glide: 0.065,
  osc1: 'sawtooth',
  osc2: 'triangle',
  tune1: 0,
  tune2: 0,
  detune: 12,
  mix: 0.42,
  sub: 0.12,
  noise: 0.012,
  attack: 0.11,
  decay: 0.9,
  sustain: 0.71,
  release: 1.1,
  filterType: 'lowpass',
  cutoff: 1560,
  resonance: 1.9,
  filterAttack: 0.23,
  filterDecay: 0.82,
  filterSustain: 0.48,
  filterRelease: 1.1,
  filterAmount: 0.4,
  lfoShape: 'sine',
  lfoTarget: 'cutoff',
  lfoRate: 0.48,
  lfoSync: true,
  lfoDivision: 4,
  lfoDepth: 0.27,
  drive: 0.15,
  chorus: 0.35,
  delay: 0.18,
  delayDivision: 0.75,
  feedback: 0.29,
  reverb: 0.38,
  volume: 0.65,
  velocitySensitivity: 0.64,
  bendRange: 2,
  heat: 0,
  motion: 0,
  space: 0,
  edge: 0,
  mappings: {
    heat: { target: 'cutoff', min: 0.13, max: 0.97 },
    motion: { target: 'lfoDepth', min: 0, max: 0.85 },
    space: { target: 'reverb', min: 0, max: 0.9 },
    edge: { target: 'drive', min: 0, max: 0.68 },
  },
  visual: DEFAULT_VISUAL,
};

function voice(
  name: string,
  category: string,
  changes: Partial<Patch>,
  visual: Partial<VisualConfig> = {},
  mappings: Partial<Record<Macro, MacroMapping>> = {},
): Patch {
  const patch: Patch = {
    ...BASE,
    ...changes,
    id: 'factory-' + name.toLowerCase().replaceAll(' ', '-'),
    name,
    category,
    visual: { ...DEFAULT_VISUAL, pitchHues: [...DEFAULT_VISUAL.pitchHues], ...visual },
    mappings: Object.fromEntries(
      MACROS.map((k) => [k, { ...(mappings[k] ?? BASE.mappings[k]) }]),
    ) as Record<Macro, MacroMapping>,
  };
  for (const key of MACROS) {
    const { target, min, max } = patch.mappings[key];
    patch[key] = Math.max(0, Math.min(1, (getControl(patch, target) - min) / (max - min)));
  }
  return patch;
}

export const ORIGINAL_PRESETS: Patch[] = [
  voice('Prism Current', 'Motion Pad', {}),
  voice(
    'Subduction',
    'Mono Bass',
    {
      mode: 'mono',
      osc1: 'square',
      osc2: 'sawtooth',
      tune1: -12,
      tune2: -12,
      mix: 0.31,
      sub: 0.56,
      noise: 0,
      attack: 0.006,
      decay: 0.18,
      sustain: 0.56,
      release: 0.08,
      cutoff: 310,
      resonance: 2.8,
      filterAttack: 0.004,
      filterDecay: 0.2,
      filterSustain: 0.06,
      filterRelease: 0.09,
      filterAmount: 0.62,
      glide: 0.075,
      drive: 0.19,
      chorus: 0.04,
      delay: 0,
      reverb: 0.025,
      lfoDepth: 0,
      volume: 0.48,
    },
    { palette: 'ember', hueOffset: 20 },
  ),
  voice(
    'Glass Orchard',
    'Crystal Pluck',
    {
      osc1: 'sine',
      osc2: 'triangle',
      tune2: 19,
      detune: 3.1,
      mix: 0.37,
      sub: 0,
      noise: 0.016,
      attack: 0.003,
      decay: 0.88,
      sustain: 0.07,
      release: 0.72,
      cutoff: 4620,
      resonance: 2.7,
      filterAttack: 0.002,
      filterDecay: 0.22,
      filterSustain: 0.12,
      filterRelease: 0.45,
      filterAmount: 0.4,
      lfoDepth: 0.032,
      lfoTarget: 'pitch',
      lfoSync: false,
      lfoRate: 4.3,
      drive: 0.015,
      chorus: 0.08,
      delay: 0.24,
      feedback: 0.34,
      reverb: 0.32,
      velocitySensitivity: 0.9,
      volume: 0.88,
    },
    { hueOffset: 135 },
  ),
  voice(
    'Copper Wire',
    'Expressive Lead',
    {
      mode: 'mono',
      osc1: 'sawtooth',
      osc2: 'square',
      mix: 0.21,
      detune: 5,
      sub: 0.04,
      attack: 0.016,
      decay: 0.19,
      sustain: 0.72,
      release: 0.18,
      cutoff: 2230,
      resonance: 2.2,
      filterAttack: 0.025,
      filterDecay: 0.26,
      filterSustain: 0.3,
      filterRelease: 0.15,
      filterAmount: 0.35,
      lfoTarget: 'pitch',
      lfoSync: false,
      lfoRate: 5.1,
      lfoDepth: 0.05,
      drive: 0.21,
      chorus: 0.12,
      delay: 0.19,
      reverb: 0.13,
      glide: 0.11,
      volume: 0.61,
    },
    { palette: 'ember', hueOffset: 48 },
  ),
  voice(
    'Felt Voltage',
    'Warm Keys',
    {
      osc1: 'triangle',
      osc2: 'sine',
      tune2: 12,
      mix: 0.19,
      detune: 2.8,
      sub: 0.04,
      noise: 0.003,
      attack: 0.009,
      decay: 1.5,
      sustain: 0.18,
      release: 0.34,
      cutoff: 1690,
      resonance: 0.7,
      filterAttack: 0.01,
      filterDecay: 0.46,
      filterSustain: 0.15,
      filterRelease: 0.4,
      filterAmount: 0.22,
      lfoTarget: 'amp',
      lfoSync: false,
      lfoRate: 3.45,
      lfoDepth: 0.09,
      drive: 0.08,
      chorus: 0.29,
      delay: 0.065,
      reverb: 0.19,
      velocitySensitivity: 0.92,
      volume: 0.88,
    },
    { palette: 'aurora', hueOffset: 41 },
  ),
  voice(
    'Polar Drift',
    'Evolving Pad',
    {
      osc1: 'triangle',
      osc2: 'sawtooth',
      tune2: 7,
      detune: 18,
      mix: 0.36,
      sub: 0.09,
      noise: 0.045,
      attack: 1.2,
      decay: 2.4,
      sustain: 0.83,
      release: 3.1,
      cutoff: 1190,
      resonance: 2.5,
      filterAttack: 2.4,
      filterDecay: 2.1,
      filterSustain: 0.42,
      filterRelease: 2.8,
      filterAmount: 0.59,
      lfoDivision: 8,
      lfoDepth: 0.38,
      drive: 0.05,
      chorus: 0.54,
      delay: 0.22,
      reverb: 0.54,
      volume: 0.64,
    },
    { palette: 'aurora', hueOffset: 110 },
  ),
  voice(
    'Acid Relay',
    'Sequence Bass',
    {
      mode: 'mono',
      osc1: 'sawtooth',
      osc2: 'square',
      tune1: -12,
      tune2: 0,
      detune: 1.5,
      mix: 0.12,
      sub: 0.17,
      noise: 0.006,
      attack: 0.004,
      decay: 0.25,
      sustain: 0.21,
      release: 0.095,
      cutoff: 420,
      resonance: 7.4,
      filterAttack: 0.002,
      filterDecay: 0.17,
      filterSustain: 0.035,
      filterRelease: 0.1,
      filterAmount: 0.8,
      glide: 0.055,
      lfoShape: 'triangle',
      lfoDivision: 0.5,
      lfoDepth: 0.12,
      drive: 0.29,
      chorus: 0.03,
      delay: 0.14,
      delayDivision: 0.75,
      feedback: 0.2,
      reverb: 0.05,
      volume: 0.56,
    },
    { hueOffset: 78 },
    { edge: { target: 'resonance', min: 0.05, max: 0.95 } },
  ),
  voice(
    'Silver Choir',
    'Air Pad',
    {
      osc1: 'sawtooth',
      osc2: 'square',
      tune2: 12,
      detune: 8,
      mix: 0.3,
      sub: 0,
      noise: 0.06,
      attack: 0.43,
      decay: 1.4,
      sustain: 0.68,
      release: 1.9,
      filterType: 'bandpass',
      cutoff: 840,
      resonance: 1.55,
      filterAttack: 0.65,
      filterDecay: 1.2,
      filterSustain: 0.6,
      filterRelease: 1.6,
      filterAmount: 0.18,
      lfoSync: false,
      lfoRate: 0.28,
      lfoDepth: 0.16,
      chorus: 0.47,
      reverb: 0.49,
      delay: 0.1,
      drive: 0.1,
      volume: 0.82,
    },
    { palette: 'aurora', hueOffset: 190 },
    { edge: { target: 'noise', min: 0, max: 0.25 } },
  ),
];

export interface PresetInfo {
  pack: string;
  role: Role;
  family: string;
  articulation: string;
  description: string;
  tags: string;
}

const ROLE_MACROS: Partial<Record<Role, Partial<Record<Macro, MacroMapping>>>> = {
  Bass: {
    motion: { target: 'glide', min: 0, max: 0.28 },
    edge: { target: 'drive', min: 0, max: 0.83 },
  },
  Lead: {
    motion: { target: 'lfoDepth', min: 0, max: 0.6 },
    edge: { target: 'detune', min: 0, max: 1 },
  },
  Pluck: {
    motion: { target: 'delay', min: 0, max: 0.78 },
    edge: { target: 'filterAmount', min: 0, max: 1 },
  },
  Keys: { motion: { target: 'chorus', min: 0, max: 1 } },
  Sequence: {
    space: { target: 'delay', min: 0, max: 0.8 },
    edge: { target: 'resonance', min: 0, max: 0.83 },
  },
  Percussion: {
    motion: { target: 'filterAmount', min: 0, max: 1 },
    edge: { target: 'noise', min: 0, max: 1 },
  },
  Texture: { edge: { target: 'noise', min: 0, max: 1 } },
};
const originalRoles: Role[] = ['Pad', 'Bass', 'Pluck', 'Lead', 'Keys', 'Pad', 'Bass', 'Pad'];
const metadata = new Map<string, PresetInfo>();
for (const [i, p] of ORIGINAL_PRESETS.entries())
  metadata.set(p.id, {
    pack: 'Originals',
    role: originalRoles[i],
    family: p.name,
    articulation: 'Original',
    description: p.category,
    tags: 'original',
  });

const expanded: Patch[] = [];
// Present family originals first when browsing the whole bank. Within a family,
// each named articulation changes actual synthesis, envelopes, motion and/or effects.
for (let index = 0; index < 8; index++)
  for (const bank of BANKS) {
    for (const [family, role, sound, description] of bank.families) {
      const [articulation, shape] = ARTICULATIONS[role][index];
      const original = { ...BASE, ...ROLE_SETTINGS[role], ...sound };
      const name = index === 0 ? family : family + ' · ' + articulation;
      const p = voice(
        name,
        role,
        {
          ...ROLE_SETTINGS[role],
          ...sound,
          ...shape(original),
          volume: VOLUMES[family]?.[index] ?? original.volume,
        },
        { hueOffset: bank.hue },
        ROLE_MACROS[role],
      );
      p.id =
        'factory-' +
        family.toLowerCase().replaceAll(' ', '-') +
        '-' +
        articulation.toLowerCase().replaceAll(' ', '-');
      metadata.set(p.id, {
        pack: bank.name,
        role,
        family,
        articulation,
        description,
        tags: bank.tags,
      });
      expanded.push(p);
    }
  }
export const LEGACY_PROGRAMS = ORIGINAL_PRESETS.length + expanded.length;
const expansionBanks = [...ELECTRIC_BANKS, ...KEYBOARD_BANKS, ...ENSEMBLE_BANKS, ...MOTION_BANKS];
const newPrograms: Patch[] = [];
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-$/, '');
// Compile each source once. All variants retain the source's own filter,
// oscillator and articulation decisions unless the playing technique calls for a change.
for (const bank of expansionBanks) {
  for (const [family, role, sound, description] of bank.families) {
    const usesTable = sound.osc1 === 'wavetable' || sound.osc2 === 'wavetable';
    const usesFm = sound.osc1 === 'fm' || sound.osc2 === 'fm';
    const edge = usesTable
      ? { target: 'wavePosition' as const, min: 0, max: 1 }
      : usesFm
        ? { target: 'fmIndex' as const, min: 0.01, max: 0.82 }
        : undefined;
    const seed = voice(
      family,
      role,
      { ...ROLE_SETTINGS[role], ...sound },
      {
        hueOffset: bank.hue,
        palette: bank.hue < 80 ? 'ember' : bank.hue > 160 ? 'aurora' : 'spectrum',
        ...(usesTable
          ? { yTarget: 'wavePosition' as const }
          : usesFm
            ? { yTarget: 'fmIndex' as const }
            : {}),
      },
      { ...ROLE_MACROS[role], ...(edge ? { edge } : {}) },
    );
    const styles = [...ARTICULATIONS[role], ...PLAYING_STYLES[role]];
    for (const [index, [articulation, shape]] of styles.entries()) {
      const gain = EXPANSION_TRIMS[family]?.[index] ?? 0.7;
      const p: Patch = {
        ...seed,
        ...shape(seed),
        ...(gain > 1 ? { trimDb: Number((20 * Math.log10(gain)).toFixed(4)) } : {}),
        id: 'factory-atelier-' + slug(family) + '-' + slug(articulation),
        name: index ? family + ' · ' + articulation : family,
        volume: Math.min(1, gain),
      };
      p.visual = { ...p.visual, pitchHues: [...p.visual.pitchHues] };
      p.mappings = {
        heat: { ...p.mappings.heat },
        motion: { ...p.mappings.motion },
        space: { ...p.mappings.space },
        edge: { ...p.mappings.edge },
      };
      for (const macro of MACROS) {
        const { target, min, max } = p.mappings[macro];
        p[macro] = Math.max(0, Math.min(1, (getControl(p, target) - min) / (max - min)));
      }
      metadata.set(p.id, {
        pack: bank.name,
        role,
        family,
        articulation,
        description,
        tags: [
          bank.tags,
          usesTable ? 'wavetable morph scan' : '',
          usesFm ? 'FM frequency modulation' : '',
        ]
          .join(' ')
          .trim(),
      });
      newPrograms.push(p);
    }
  }
}
const stringPrograms = STRING_WORKSHOP.map(([name, role, sound, description]) => {
  const p = voice(
    name,
    role,
    {
      osc1: 'string',
      osc2: 'sine',
      mix: 0,
      tune1: 0,
      tune2: 0,
      detune: 0,
      sub: 0,
      noise: 0,
      attack: 0.002,
      decay: 0.06,
      sustain: 1,
      release: 0.28,
      cutoff: 6800,
      resonance: 0.72,
      filterType: 'lowpass',
      filterAmount: 0.03,
      filterAttack: 0.004,
      filterDecay: 0.16,
      filterSustain: 0,
      filterRelease: 0.14,
      lfoDepth: 0,
      chorus: 0,
      delay: 0,
      reverb: 0.1,
      drive: 0.015,
      feedback: 0.18,
      velocitySensitivity: 0.84,
      volume: 0.72,
      glide: 0,
      ...sound,
    },
    { palette: 'ember', hueOffset: 36, xTarget: 'stringDamping', yTarget: 'stringSympathy' },
    {
      heat: { target: 'cutoff', min: 0.13, max: 1 },
      motion: { target: 'stringPosition', min: 0, max: 1 },
      space: { target: 'stringSympathy', min: 0, max: 1 },
      edge: { target: 'stringDamping', min: 1, max: 0 },
    },
  );
  p.id = 'factory-string-' + slug(name);
  metadata.set(p.id, {
    pack: 'String Workshop',
    role,
    family: name,
    articulation: 'Original',
    description,
    tags: 'waveguide physical modeled string pluck hammer acoustic ' + p.stringExciter,
  });
  return p;
});
const recordedPrograms = RECORDED_BANKS.map((bank) => {
  const p = voice(
    bank.name,
    bank.category,
    {
      recordedBank: bank.id,
      attack: 0.001,
      decay: 0.08,
      sustain: 1,
      release: 0.22,
      cutoff: 11000,
      resonance: 0.72,
      filterAmount: 0,
      filterAttack: 0.002,
      filterDecay: 0.1,
      filterSustain: 0,
      filterRelease: 0.15,
      glide: 0,
      lfoDepth: 0,
      drive: 0,
      chorus: 0,
      delay: 0,
      reverb: 0.08,
      volume: 0.88,
      trimDb: bank.trimDb ?? 13,
      velocitySensitivity: 0.44,
    },
    { palette: 'ember', xTarget: 'cutoff', yTarget: 'reverb' },
  );
  p.id = 'factory-recorded-' + bank.id;
  metadata.set(p.id, {
    pack: 'Recording Room',
    role: ROLES.find((role) => role === bank.category) ?? 'Texture',
    family: bank.name,
    articulation: 'Original',
    description: bank.description,
    tags: 'recorded multisample sampled instrument velocity layers round robin',
  });
  return p;
});

export const FACTORY_PRESETS: Patch[] = [
  ...ORIGINAL_PRESETS,
  ...expanded,
  ...newPrograms,
  ...stringPrograms,
  ...recordedPrograms,
];
export function getPresetInfo(id: string): PresetInfo | undefined {
  return metadata.get(id);
}
export const PRESET_LIBRARY_INFO = {
  total: FACTORY_PRESETS.length,
  originals: ORIGINAL_PRESETS.length,
  families: [...BANKS, ...expansionBanks].reduce((sum, bank) => sum + bank.families.length, 0),
  legacyPrograms: LEGACY_PROGRAMS,
  expansionPrograms: newPrograms.length,
  expansionFamilies: expansionBanks.reduce((sum, bank) => sum + bank.families.length, 0),
  expansionArticulations: 16,
  recordedPrograms: recordedPrograms.length,
  modeledStrings: stringPrograms.length,
  articulations: 8,
  packs: [
    'Originals',
    ...[...BANKS, ...expansionBanks].map((bank) => bank.name),
    'String Workshop',
    'Recording Room',
  ],
};

export const PARAM_RANGES = {
  ...CONTROL_RANGES,
  fmDecay: [0, 8],
  trimDb: [-12, 16],
  tune1: [-24, 24],
  tune2: [-24, 24],
  attack: [0.001, 8],
  decay: [0.005, 8],
  sustain: [0, 1],
  release: [0.005, 12],
  filterAttack: [0.001, 8],
  filterDecay: [0.005, 8],
  filterSustain: [0, 1],
  filterRelease: [0.005, 12],
  lfoRate: [0.025, 24],
  lfoDivision: [0.125, 16],
  delayDivision: [0.125, 4],
  feedback: [0, 0.88],
  velocitySensitivity: [0, 1],
  bendRange: [1, 24],
  heat: [0, 1],
  motion: [0, 1],
  space: [0, 1],
  edge: [0, 1],
} as const;
export function parsePatch(input: unknown): Patch {
  const p = record(input),
    v = record(p.visual),
    rawMappings = record(p.mappings);
  const userInstrument = p.userInstrument === undefined ? undefined : parseUserInstrument(p.userInstrument);
  if (userInstrument && p.recordedBank !== userInstrumentId(userInstrument))
    throw new Error('The instrument ID does not match its recordings and mappings.');
  if (!userInstrument && p.recordedBank !== undefined &&
      (typeof p.recordedBank !== 'string' || !recordedBankInfo(p.recordedBank)))
    throw new Error('Unknown recorded instrument bank');
  const result: Patch = {
    ...BASE,
    ...(p.fm4 === undefined ? {} : { fm4: parseFm4(p.fm4) }),
    ...(userInstrument ? { userInstrument } : {}),
    ...(typeof p.recordedBank === 'string' ? { recordedBank: p.recordedBank } : {}),
    ...(p.tuning === undefined ? {} : { tuning: parseTuning(p.tuning) }),
    ...(p.stringExciter === undefined
      ? {}
      : { stringExciter: choice(p.stringExciter, STRING_EXCITERS, 'string excitation') }),
    ...(p.waveTable === undefined
      ? {}
      : { waveTable: choice(p.waveTable, TABLE_NAMES, 'wavetable') }),
    ...(p.waveFrames === undefined ? {} : { waveFrames: parseWaveFrames(p.waveFrames) }),
    id: textField(p.id, 'patch ID'),
    name: textField(p.name, 'patch name'),
    category: textField(p.category, 'category'),
    mode: choice(p.mode, ['poly', 'mono'], 'voice mode'),
    osc1: choice(p.osc1, OSCILLATOR_WAVES, 'wave 1'),
    osc2: choice(p.osc2, OSCILLATOR_WAVES, 'wave 2'),
    filterType: choice(p.filterType, ['lowpass', 'highpass', 'bandpass'], 'filter type'),
    lfoTarget: choice(p.lfoTarget, ['pitch', 'cutoff', 'amp', 'wavePosition'], 'LFO destination'),
    lfoShape: choice(p.lfoShape, WAVES, 'LFO shape'),
    lfoSync: bool(p.lfoSync, 'LFO sync'),
    mappings: { ...BASE.mappings },
    visual: {
      ...(v.pitchReference === undefined
        ? {}
        : { pitchReference: bounded(v.pitchReference, 400, 480, 'tuner reference') }),
      ...(v.stageView === undefined
        ? {}
        : {
            stageView: choice(
              v.stageView,
              ['pitch-map', 'oscilloscope', 'spectrum', 'tuner'] as const,
              'field view',
            ),
          }),
      palette: choice(v.palette, ['spectrum', 'aurora', 'ember'], 'palette'),
      quality: choice(v.quality, ['low', 'medium', 'high'], 'quality'),
      hueOffset: bounded(v.hueOffset, 0, 360, 'hue offset'),
      reducedMotion: bool(v.reducedMotion, 'reduced motion'),
      xTarget: choice(v.xTarget, CONTROL_TARGETS, 'X axis'),
      yTarget: choice(v.yTarget, CONTROL_TARGETS, 'Y axis'),
      pitchHues: [],
    },
  };
  if (result.waveTable === 'custom' && !result.waveFrames)
    throw Error('Imported wavetable data is missing');
  if (result.visual.xTarget === result.visual.yTarget)
    throw new Error('Choose separate parameters for the X and Y axes');
  if (!Array.isArray(v.pitchHues) || v.pitchHues.length !== 12)
    throw new Error('Expected 12 pitch colors');
  result.visual.pitchHues = v.pitchHues.map((h) => bounded(h, 0, 360, 'pitch hue'));
  const parameters: Record<string, unknown> = { ...FM_DEFAULTS, ...p };
  for (const key of Object.keys(PARAM_RANGES) as (keyof typeof PARAM_RANGES)[]) {
    const [min, max] = PARAM_RANGES[key];
    if (
      (key === 'wavePosition' || key === 'trimDb' || Object.hasOwn(STRING_DEFAULTS, key)) &&
      parameters[key] === undefined
    )
      continue;
    result[key] = bounded(parameters[key], min, max, key);
  }
  for (const key of MACROS) {
    const m = record(rawMappings[key]);
    result.mappings[key] = {
      target: choice(m.target, SOUND_TARGETS, 'macro target'),
      min: bounded(m.min, 0, 1, 'macro minimum'),
      max: bounded(m.max, 0, 1, 'macro maximum'),
    };
  }
  return result;
}
