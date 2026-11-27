import type { OscillatorWave, Patch } from '../types';

type Sound = Partial<Omit<Patch, 'id' | 'name' | 'category' | 'visual' | 'mappings'>>;

/** Oscillator B enters at mix, before the selected filter and envelopes. */
export function pair(
  osc1: OscillatorWave,
  osc2: OscillatorWave,
  mix: number,
  cutoff: number,
  shape: Sound,
): Sound {
  return { osc1, osc2, mix, cutoff, ...shape };
}

/** A carrier with a separate modulator. Ratio is modulator / carrier, index is in radians. */
export function fm(
  fmRatio: number,
  fmIndex: number,
  fmDecay: number,
  partner: OscillatorWave,
  mix: number,
  cutoff: number,
  shape: Sound,
): Sound {
  return { osc1: 'fm', osc2: partner, fmRatio, fmIndex, fmDecay, mix, cutoff, ...shape };
}
