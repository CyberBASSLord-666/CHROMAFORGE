import { getControl, MACROS, type Patch } from '../model/types';

/** Original two-operator starting sounds. Personal macro and visual assignments
 * stay with the patch being designed. Ratios are modulator/carrier. */
const source = {
  osc1: 'fm',
  osc2: 'sine',
  tune1: 0,
  tune2: 0,
  detune: 0,
  mode: 'poly',
  glide: 0,
  sub: 0,
  noise: 0,
  filterType: 'lowpass',
  resonance: 0.73,
  filterAmount: 0,
  lfoDepth: 0,
  drive: 0.025,
  chorus: 0.09,
  delay: 0,
  reverb: 0.13,
  volume: 0.65,
  velocitySensitivity: 0.86,
} satisfies Partial<Patch>;
export const FM_VOICINGS = [
  {
    name: 'Tine keys',
    values: {
      ...source,
      fmRatio: 1,
      fmIndex: 3.6,
      fmDecay: 0.52,
      mix: 0.12,
      cutoff: 8700,
      attack: 0.004,
      decay: 1.0,
      sustain: 0.36,
      release: 0.64,
    },
  },
  {
    name: 'Porcelain bell',
    values: {
      ...source,
      fmRatio: 3.51,
      fmIndex: 4.15,
      fmDecay: 0.74,
      mix: 0.055,
      cutoff: 11400,
      attack: 0.003,
      decay: 1.5,
      sustain: 0.04,
      release: 1.65,
      reverb: 0.23,
    },
  },
  {
    name: 'Reed lead',
    values: {
      ...source,
      fmRatio: 2,
      fmIndex: 1.15,
      fmDecay: 0,
      mix: 0.07,
      cutoff: 4100,
      attack: 0.036,
      decay: 0.32,
      sustain: 0.78,
      release: 0.19,
      mode: 'mono',
      glide: 0.075,
      chorus: 0.15,
    },
  },
] as const;

export function applyFmVoicing(patch: Patch, values: (typeof FM_VOICINGS)[number]['values']): Patch {
  const next = { ...patch, ...values };
  for (const macro of MACROS) {
    const { target, min, max } = patch.mappings[macro];
    if (target in values && max !== min) {
      next[macro] = Math.max(0, Math.min(1, (getControl(next, target) - min) / (max - min)));
    }
  }
  return next;
}
