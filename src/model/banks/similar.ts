import { OSCILLATOR_WAVES, type Patch } from '../types';
import { RECORDED_BANKS } from '../recorded';
import type { LibraryEntry } from './search';

const toneCache = new WeakMap<Patch, number[]>();
// A doubling occupies an equal distance anywhere in an envelope or filter range.
const logPosition = (v: number, min: number, max: number) =>
  Math.log(v / min) / Math.log(max / min);
function tone(p: Patch): number[] {
  const existing = toneCache.get(p);
  if (existing) return existing;
  const synth = p.recordedBank ? 0 : 1;
  const one = synth * (1 - p.mix),
    two = synth * p.mix;
  const fmLevel = (p.osc1 === 'fm' ? one : 0) + (p.osc2 === 'fm' ? two : 0);
  const tableLevel = (p.osc1 === 'wavetable' ? one : 0) + (p.osc2 === 'wavetable' ? two : 0);
  const stringLevel = (p.osc1 === 'string' ? one : 0) + (p.osc2 === 'string' ? two : 0);
  const modulation = (fmLevel * p.fmIndex) / 10;
  const vector = [
    ...OSCILLATOR_WAVES.map((w) => (p.osc1 === w ? one : 0) + (p.osc2 === w ? two : 0)),
    ...(['prism', 'reed', 'fold', 'hollow', 'vowel', 'alloy', 'custom'] as const).map((name) =>
      (p.waveTable ?? 'prism') === name ? 0.6 * tableLevel : 0,
    ),
    0.8 * tableLevel * (p.wavePosition ?? 0.5),
    stringLevel * (p.stringPosition ?? 0.19) * 2,
    stringLevel * (p.stringDamping ?? 0.42),
    stringLevel * logPosition(p.stringDecay ?? 2.4, 0.18, 12),
    stringLevel * (p.stringSympathy ?? 0.15),
    ...(['finger', 'pick', 'hammer'] as const).map((e) =>
      e === (p.stringExciter ?? 'finger') ? stringLevel : 0,
    ),
    modulation,
    modulation * logPosition(p.fmRatio, 0.25, 12),
    (modulation * Math.log1p(p.fmDecay)) / Math.log(9),
    (one * p.tune1) / 24,
    (two * p.tune2) / 24,
    (synth * 0.4 * p.detune) / 50,
    synth * 0.8 * p.sub,
    synth * p.noise,
    ...RECORDED_BANKS.map((b) => (b.id === p.recordedBank ? 1.5 : 0)),
    ...(['lowpass', 'bandpass', 'highpass'] as const).map((f) => (p.filterType === f ? 0.85 : 0)),
    1.7 * logPosition(p.cutoff, 45, 18000),
    (0.7 * p.resonance) / 16,
    p.filterAmount,
    1.45 * logPosition(p.attack, 0.001, 8),
    logPosition(p.decay, 0.005, 8),
    1.2 * p.sustain,
    1.2 * logPosition(p.release, 0.005, 12),
    p.filterAmount * logPosition(p.filterAttack, 0.001, 8),
    p.filterAmount * p.filterSustain,
    p.filterAmount * logPosition(p.filterDecay, 0.005, 8),
    p.filterAmount * logPosition(p.filterRelease, 0.005, 12),
    ...(['pitch', 'cutoff', 'amp', 'wavePosition'] as const).map((t) =>
      p.lfoTarget === t ? 0.7 * p.lfoDepth : 0,
    ),
    p.lfoDepth *
      (p.lfoSync ? logPosition(p.lfoDivision, 0.125, 16) : logPosition(p.lfoRate, 0.025, 24)),
    p.drive,
    0.65 * p.chorus,
    0.65 * p.delay,
    0.75 * p.reverb,
    0.45 * p.delay * p.feedback,
  ];
  toneCache.set(p, vector);
  return vector;
}

/** Compare the actual audible settings, independent of labels, output trim and visual styling. */
export function similarSounds(entries: LibraryEntry[], reference: Patch): LibraryEntry[] {
  const origin = tone(reference);
  return entries
    .filter((e) => e.patch.id !== reference.id)
    .map((entry) => {
      const candidate = tone(entry.patch);
      let distance = 0;
      for (let i = 0; i < origin.length; i++) distance += (origin[i] - candidate[i]) ** 2;
      return { entry, distance };
    })
    .sort((a, b) => a.distance - b.distance)
    .map(({ entry }) => entry);
}
