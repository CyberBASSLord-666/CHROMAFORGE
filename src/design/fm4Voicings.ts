import { defaultFm4, type Fm4Patch } from '../model/fm4';
import { getControl, MACROS, type Patch } from '../model/types';

const base = {
  osc1: 'fm4', osc2: 'sine', mode: 'poly', glide: 0,
  tune1: 0, tune2: 0, detune: 0, mix: 0, sub: 0, noise: 0,
  filterType: 'lowpass', cutoff: 11000, resonance: 0.71, filterAmount: 0,
  lfoDepth: 0, drive: 0, chorus: 0.05, delay: 0, reverb: 0.12,
  volume: 0.68, velocitySensitivity: 0.72,
} satisfies Partial<Patch>;
const make = (algorithm: Fm4Patch['algorithm'], ratios: number[], levels: number[], feedback: number,
  envelopes: [number, number, number, number][]): Fm4Patch => ({
  algorithm, feedback,
  operators: ratios.map((ratio, i) => ({ ratio, level: levels[i], attack: envelopes[i][0],
    decay: envelopes[i][1], sustain: envelopes[i][2], release: envelopes[i][3] })) as Fm4Patch['operators'],
});
export const FM4_VOICINGS = [
  { name: 'Four-op tine', description: 'Two pairs: a warm fundamental and a short bright strike.',
    values: { ...base, fm4: defaultFm4(), attack: 0.004, decay: 1.2, sustain: 0.45, release: 0.8 } },
  { name: 'Glass cascade', description: 'A four-stage stack with inharmonic ratios and a falling spectrum.',
    values: { ...base, fm4: make('stack', [1, 2.77, 1.23, 7.1], [1, 0.48, 0.19, 0.12], 0.04,
      [[0.003, 2.2, 0, 1.8], [0.002, 1.4, 0, 1.2], [0.002, 0.6, 0, 0.6], [0.001, 0.25, 0, 0.25]]),
      attack: 0.003, decay: 2.2, sustain: 0.1, release: 2, reverb: 0.23 } },
  { name: 'Bloom pad', description: 'Three slowly rising modulators feed one sustained carrier.',
    values: { ...base, fm4: make('fan', [1, 1, 2, 3], [1, 0.15, 0.08, 0.06], 0.12,
      [[0.18, 0.8, 0.85, 1.4], [0.8, 1.2, 0.3, 1], [1.3, 1.8, 0.24, 1.2], [0.4, 0.9, 0.3, 0.9]]),
      attack: 0.18, decay: 0.8, sustain: 0.85, release: 1.6, chorus: 0.14, reverb: 0.2 } },
  { name: 'Four drawbars', description: 'Four unmodulated carriers mix octave and harmonic ratios.',
    values: { ...base, fm4: make('additive', [1, 2, 3, 4], [1, 0.7, 0.5, 0.32], 0,
      [[0.004, 0.1, 1, 0.12], [0.004, 0.1, 1, 0.12], [0.004, 0.1, 1, 0.12], [0.004, 0.1, 1, 0.12]]),
      attack: 0.004, decay: 0.1, sustain: 1, release: 0.15, velocitySensitivity: 0.35 } },
] satisfies { name: string; description: string; values: Partial<Patch> & { fm4: Fm4Patch } }[];

export function applyFm4Voicing(patch: Patch, values: typeof FM4_VOICINGS[number]['values']): Patch {
  const next = { ...patch, ...values, fm4: structuredClone(values.fm4) };
  delete next.recordedBank;
  delete next.userInstrument;
  for (const macro of MACROS) {
    const { target, min, max } = patch.mappings[macro];
    if (target in values && max !== min)
      next[macro] = Math.max(0, Math.min(1, (getControl(next, target) - min) / (max - min)));
  }
  return next;
}
