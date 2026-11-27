import type { Patch } from '../types';
import type { Role } from './families';

type Style = [name: string, shape: (voice: Patch) => Partial<Patch>];
/** Change the source itself if it has a modulator or scan dimension. Subtractive
 * sources receive the analogous change in harmonic content from their filter. */
function brightness(p: Patch, amount: number): Partial<Patch> {
  if (p.osc1 === 'wavetable' || p.osc2 === 'wavetable')
    return {
      wavePosition: Math.max(0, Math.min(1, (p.wavePosition ?? 0.5) + (amount - 1) * 0.63)),
    };
  if (p.osc1 === 'fm' || p.osc2 === 'fm') return { fmIndex: Math.min(10, p.fmIndex * amount) };
  return { cutoff: Math.min(15000, p.cutoff * amount) };
}
export const PLAYING_STYLES: Record<Role, Style[]> = {
  Bass: [
    [
      'Ghost fingers',
      (p) => ({
        ...brightness(p, 0.58),
        filterAmount: 0.22,
        attack: 0.012,
        decay: 0.19,
        sustain: 0.27,
        velocitySensitivity: 0.92,
      }),
    ],
    [
      'Snapback',
      (p) => ({
        ...brightness(p, 1.66),
        filterDecay: 0.055,
        filterAmount: 0.83,
        release: 0.072,
        sustain: 0.41,
      }),
    ],
    [
      'Pedal tone',
      (p) => ({
        ...brightness(p, 0.73),
        tune2: p.tune1,
        mix: 0.28,
        sustain: 0.94,
        filterSustain: 0.62,
        attack: 0.045,
        reverb: 0.035,
      }),
    ],
    [
      'Envelope wah',
      (p) => ({
        filterType: 'bandpass',
        cutoff: Math.max(290, p.cutoff * 0.67),
        resonance: 2.45,
        filterAttack: 0.113,
        filterDecay: 0.29,
        filterAmount: 0.74,
      }),
    ],
    [
      'Twin course',
      (p) => ({ tune2: p.tune1 + 12, mix: 0.26, detune: 10, sub: 0.28, chorus: 0.19, decay: 0.48 }),
    ],
    [
      'Slow crank',
      (p) => ({
        ...brightness(p, 1.24),
        lfoTarget: 'cutoff',
        lfoShape: 'sawtooth',
        lfoSync: true,
        lfoDivision: 2,
        lfoDepth: 0.51,
        sustain: 0.78,
      }),
    ],
    [
      'Overload',
      (p) => ({
        ...brightness(p, 1.43),
        drive: 0.52,
        filterAmount: 0.38,
        sub: 0.17,
        release: 0.1,
        resonance: 1.46,
      }),
    ],
    [
      'Space between',
      (p) => ({
        ...brightness(p, 0.82),
        decay: 0.17,
        sustain: 0.17,
        delay: 0.33,
        delayDivision: 1.5,
        feedback: 0.4,
        reverb: 0.15,
      }),
    ],
  ],
  Lead: [
    [
      'Soft tongue',
      (p) => ({
        ...brightness(p, 0.61),
        attack: 0.064,
        filterAttack: 0.113,
        release: 0.19,
        velocitySensitivity: 0.91,
      }),
    ],
    [
      'Hard tongue',
      (p) => ({
        ...brightness(p, 1.58),
        attack: 0.004,
        decay: 0.287,
        filterAttack: 0.008,
        filterDecay: 0.099,
        filterAmount: 0.65,
      }),
    ],
    [
      'Cantabile',
      (p) => ({
        ...brightness(p, 0.79),
        glide: 0.13,
        sustain: 0.92,
        attack: 0.076,
        lfoTarget: 'pitch',
        lfoSync: false,
        lfoRate: 4.24,
        lfoDepth: 0.091,
      }),
    ],
    [
      'Lower harmony',
      (p) => ({ tune2: p.tune1 - 5, mix: 0.33, detune: 8.3, chorus: 0.26, filterSustain: 0.5 }),
    ],
    [
      'Slapback solo',
      (p) => ({
        ...brightness(p, 1.14),
        delay: 0.39,
        delayDivision: 0.25,
        feedback: 0.09,
        reverb: 0.052,
        release: 0.13,
      }),
    ],
    [
      'Swell pedal',
      (p) => ({
        attack: 0.41,
        filterAttack: 0.57,
        sustain: 0.88,
        release: 0.61,
        cutoff: p.cutoff * 0.84,
        chorus: 0.27,
      }),
    ],
    [
      'Syncopated reed',
      (p) => ({
        ...brightness(p, 1.28),
        lfoTarget: 'amp',
        lfoShape: 'triangle',
        lfoSync: true,
        lfoDivision: 0.75,
        lfoDepth: 0.62,
        release: 0.095,
      }),
    ],
    [
      'Wide response',
      (p) => ({
        ...brightness(p, 1.37),
        mode: 'poly',
        attack: 0.039,
        release: 0.86,
        delayDivision: 1.5,
        delay: 0.28,
        feedback: 0.38,
        reverb: 0.35,
      }),
    ],
  ],
  Keys: [
    [
      'After hours',
      (p) => ({
        ...brightness(p, 0.53),
        attack: 0.039,
        filterAmount: 0.12,
        decay: 1.57,
        sustain: 0.26,
        drive: 0.046,
      }),
    ],
    [
      'Accent hammer',
      (p) => ({
        ...brightness(p, 1.75),
        attack: 0.002,
        decay: 0.64,
        velocitySensitivity: 0.96,
        filterAmount: 0.4,
        drive: 0.17,
      }),
    ],
    [
      'Broken chords',
      (p) => ({
        ...brightness(p, 1.23),
        decay: 0.55,
        sustain: 0.11,
        release: 0.22,
        delay: 0.29,
        delayDivision: 0.5,
        feedback: 0.32,
      }),
    ],
    [
      'Chorale',
      (p) => ({
        tune2: p.tune1 + 7,
        mix: 0.25,
        attack: 0.094,
        sustain: 0.89,
        release: 0.47,
        chorus: 0.36,
        reverb: 0.23,
      }),
    ],
    [
      'Sforzando',
      (p) => ({
        ...brightness(p, 1.4),
        attack: 0.009,
        decay: 0.18,
        sustain: 0.41,
        filterSustain: 0.16,
        filterDecay: 0.12,
        filterAmount: 0.71,
      }),
    ],
    [
      'Rotary tremble',
      (p) => ({
        cutoff: p.cutoff * 0.89,
        lfoTarget: 'amp',
        lfoRate: 6.25,
        lfoSync: false,
        lfoShape: 'triangle',
        lfoDepth: 0.56,
        chorus: 0.43,
      }),
    ],
    [
      'Pedal haze',
      (p) => ({
        ...brightness(p, 0.71),
        release: 1.81,
        attack: 0.073,
        delayDivision: 1.5,
        delay: 0.21,
        reverb: 0.41,
      }),
    ],
    [
      'Staccatissimo',
      (p) => ({
        ...brightness(p, 1.09),
        attack: 0.002,
        decay: 0.083,
        sustain: 0.055,
        release: 0.041,
        noise: 0.03,
        delay: 0.042,
      }),
    ],
  ],
  Pluck: [
    [
      'Thumb pad',
      (p) => ({
        ...brightness(p, 0.64),
        attack: 0.012,
        decay: p.decay * 0.73,
        filterAmount: 0.18,
        release: 0.17,
      }),
    ],
    [
      'Plectrum point',
      (p) => ({
        ...brightness(p, 1.69),
        attack: 0.0015,
        filterDecay: 0.067,
        filterAmount: 0.7,
        velocitySensitivity: 0.93,
      }),
    ],
    [
      'Open string',
      (p) => ({
        tune2: p.tune1,
        mix: 0.44,
        detune: 8.8,
        decay: p.decay * 1.63,
        sustain: 0.27,
        release: 0.79,
      }),
    ],
    [
      'Sympathetic course',
      (p) => ({
        tune2: p.tune1 + 19,
        mix: 0.23,
        detune: 4.5,
        release: 0.84,
        delay: 0.19,
        reverb: 0.29,
      }),
    ],
    [
      'Dead stroke',
      (p) => ({
        ...brightness(p, 0.83),
        attack: 0.002,
        decay: 0.082,
        sustain: 0.032,
        release: 0.041,
        noise: 0.033,
      }),
    ],
    [
      'Triplet repeats',
      (p) => ({
        ...brightness(p, 1.14),
        decay: p.decay * 0.61,
        delayDivision: 2 / 3,
        delay: 0.42,
        feedback: 0.45,
        release: 0.16,
      }),
    ],
    [
      'Picked tremolo',
      (p) => ({
        ...brightness(p, 1.34),
        lfoTarget: 'amp',
        lfoSync: true,
        lfoShape: 'sawtooth',
        lfoDivision: 0.25,
        lfoDepth: 0.7,
        sustain: 0.53,
      }),
    ],
    [
      'Distant plate',
      (p) => ({
        ...brightness(p, 0.76),
        attack: 0.027,
        release: 1.14,
        reverb: 0.51,
        chorus: 0.29,
        delay: 0.17,
      }),
    ],
  ],
  Pad: [
    [
      'Con sordino',
      (p) => ({
        ...brightness(p, 0.55),
        filterAmount: 0.19,
        attack: p.attack + 0.14,
        sustain: 0.77,
        chorus: 0.24,
      }),
    ],
    [
      'Bright bow',
      (p) => ({
        ...brightness(p, 1.58),
        attack: 0.079,
        filterAttack: 0.14,
        filterAmount: 0.55,
        noise: p.noise + 0.029,
      }),
    ],
    [
      'Octave desks',
      (p) => ({ tune2: p.tune1 + 12, mix: 0.36, detune: 8.3, chorus: 0.32, release: 1.39 }),
    ],
    [
      'Undercurrent',
      (p) => ({
        ...brightness(p, 0.72),
        sub: 0.29,
        attack: 0.62,
        lfoShape: 'sine',
        lfoTarget: 'amp',
        lfoDivision: 4,
        lfoSync: true,
        lfoDepth: 0.48,
      }),
    ],
    [
      'Breath entrance',
      (p) => ({
        ...brightness(p, 1.22),
        noise: p.noise + 0.077,
        attack: 0.31,
        filterAttack: 1.34,
        filterAmount: 0.52,
        release: 1.86,
      }),
    ],
    [
      'Divided fourth',
      (p) => ({
        tune2: p.tune1 + 5,
        mix: 0.32,
        detune: 15,
        release: 2.24,
        chorus: 0.47,
        filterAmount: 0.3,
      }),
    ],
    [
      'Barline swell',
      (p) => ({
        cutoff: p.cutoff * 0.76,
        attack: 0.2,
        lfoTarget: 'cutoff',
        lfoDepth: 0.65,
        lfoDivision: 4,
        lfoSync: true,
        lfoShape: 'sawtooth',
      }),
    ],
    [
      'Afterimage',
      (p) => ({
        ...brightness(p, 0.88),
        attack: 0.41,
        release: 3.67,
        delay: 0.31,
        delayDivision: 1.5,
        feedback: 0.42,
        reverb: 0.46,
      }),
    ],
  ],
  Sequence: [
    [
      'Stutter pair',
      (p) => ({
        ...brightness(p, 1.42),
        decay: 0.11,
        sustain: 0.12,
        release: 0.068,
        delay: 0.46,
        delayDivision: 0.125,
        feedback: 0.26,
      }),
    ],
    [
      'Legato pulse',
      (p) => ({
        ...brightness(p, 0.75),
        mode: 'mono',
        glide: 0.115,
        lfoTarget: 'amp',
        lfoShape: 'sine',
        lfoDivision: 0.5,
        lfoSync: true,
        lfoDepth: 0.58,
        sustain: 0.83,
      }),
    ],
    [
      'Offbeat snap',
      (p) => ({
        ...brightness(p, 1.61),
        attack: 0.003,
        decay: 0.16,
        release: 0.052,
        filterDecay: 0.075,
        filterAmount: 0.72,
      }),
    ],
    [
      'Third clock',
      (p) => ({
        cutoff: p.cutoff * 1.09,
        lfoTarget: 'amp',
        lfoShape: 'triangle',
        lfoSync: true,
        lfoDivision: 2 / 3,
        lfoDepth: 0.67,
        sustain: 0.76,
      }),
    ],
    [
      'Resonant ramp',
      (p) => ({
        cutoff: p.cutoff * 0.56,
        resonance: 2.84,
        filterAmount: 0.44,
        lfoTarget: 'cutoff',
        lfoShape: 'sawtooth',
        lfoDepth: 0.63,
        lfoDivision: 1,
      }),
    ],
    [
      'Octave relay',
      (p) => ({
        tune2: p.tune1 + 12,
        mix: 0.46,
        detune: 6.3,
        delay: 0.23,
        delayDivision: 0.5,
        release: 0.22,
      }),
    ],
    [
      'Long feedback',
      (p) => ({
        ...brightness(p, 0.69),
        sustain: 0.27,
        delay: 0.49,
        delayDivision: 1.5,
        feedback: 0.59,
        reverb: 0.2,
      }),
    ],
    [
      'Motor chord',
      (p) => ({
        ...brightness(p, 1.21),
        mode: 'poly',
        attack: 0.086,
        sustain: 0.73,
        lfoTarget: 'amp',
        lfoDivision: 0.375,
        lfoSync: true,
        lfoDepth: 0.66,
        chorus: 0.34,
      }),
    ],
  ],
  Percussion: [
    [
      'Brush head',
      (p) => ({
        ...brightness(p, 0.72),
        attack: 0.028,
        noise: Math.min(0.83, p.noise + 0.19),
        decay: p.decay * 1.22,
        drive: 0.055,
      }),
    ],
    [
      'Hard tip',
      (p) => ({
        ...brightness(p, 1.72),
        attack: 0.001,
        decay: p.decay * 0.63,
        filterDecay: 0.048,
        filterAmount: 0.69,
        drive: 0.24,
      }),
    ],
    [
      'Hand damped',
      (p) => ({
        ...brightness(p, 0.61),
        decay: 0.088,
        release: 0.034,
        sustain: 0.009,
        noise: p.noise * 0.52,
      }),
    ],
    [
      'Shell note',
      (p) => ({
        tune2: p.tune1 + 7,
        mix: 0.41,
        noise: p.noise * 0.46,
        cutoff: p.cutoff * 0.87,
        decay: p.decay * 1.5,
      }),
    ],
    [
      'Stadium wall',
      (p) => ({
        ...brightness(p, 1.15),
        delay: 0.42,
        delayDivision: 0.75,
        feedback: 0.32,
        reverb: 0.35,
        release: 0.48,
      }),
    ],
    [
      'Wire buzz',
      (p) => ({
        filterType: 'bandpass',
        cutoff: p.cutoff * 1.16,
        resonance: 1.58,
        noise: Math.min(0.84, p.noise + 0.28),
        decay: p.decay * 0.84,
        drive: 0.19,
      }),
    ],
    [
      'Friction roll',
      (p) => ({
        ...brightness(p, 1.31),
        attack: 0.052,
        sustain: 0.53,
        lfoTarget: 'amp',
        lfoShape: 'sawtooth',
        lfoSync: true,
        lfoDivision: 0.125,
        lfoDepth: 0.71,
      }),
    ],
    [
      'Low skin',
      (p) => ({
        ...brightness(p, 0.83),
        tune1: Math.max(-24, p.tune1 - 12),
        tune2: Math.max(-24, p.tune2 - 12),
        sub: 0.17,
        release: 0.28,
        noise: p.noise * 0.65,
      }),
    ],
  ],
  Texture: [
    [
      'Near field',
      (p) => ({
        ...brightness(p, 1.14),
        attack: 0.058,
        release: 0.33,
        reverb: 0.035,
        delay: 0.025,
        noise: Math.min(0.66, p.noise + 0.035),
      }),
    ],
    [
      'Thin curtain',
      (p) => ({
        filterType: 'highpass',
        cutoff: Math.min(1800, p.cutoff * 0.48),
        filterAmount: 0.16,
        sub: 0,
        attack: 0.55,
        release: 2.31,
      }),
    ],
    [
      'Molten center',
      (p) => ({
        ...brightness(p, 0.71),
        drive: 0.36,
        chorus: 0.25,
        attack: 0.38,
        filterSustain: 0.72,
        sub: 0.12,
      }),
    ],
    [
      'Night signals',
      (p) => ({
        ...brightness(p, 1.52),
        attack: 0.015,
        decay: 0.53,
        sustain: 0.13,
        delay: 0.45,
        delayDivision: 1.5,
        feedback: 0.56,
      }),
    ],
    [
      'Grain tremor',
      (p) => ({
        noise: Math.min(0.7, p.noise + 0.13),
        lfoTarget: 'amp',
        lfoShape: 'triangle',
        lfoSync: false,
        lfoRate: 7.17,
        lfoDepth: 0.58,
        release: 1.28,
      }),
    ],
    [
      'Deep arc',
      (p) => ({
        tune2: Math.max(-24, p.tune1 - 12),
        mix: 0.35,
        detune: 7.3,
        attack: 0.81,
        filterAttack: 2.79,
        filterAmount: 0.51,
      }),
    ],
    [
      'Ringing line',
      (p) => ({
        ...brightness(p, 1.33),
        sustain: 0.82,
        lfoTarget: 'pitch',
        lfoRate: 0.68,
        lfoSync: false,
        lfoDepth: 0.073,
        chorus: 0.43,
      }),
    ],
    [
      'Dispersal',
      (p) => ({
        ...brightness(p, 0.84),
        attack: 0.27,
        decay: 0.91,
        sustain: 0.31,
        release: 3.42,
        delay: 0.34,
        delayDivision: 0.75,
        reverb: 0.51,
      }),
    ],
  ],
};
