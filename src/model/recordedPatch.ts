import { sampleAuditionPoints } from './sampleZone';
import { recordedBankInfo } from './recorded';
import { getControl, MACROS, type ControlTarget, type Patch, type SoundTarget } from './types';

const synthOnly = new Set<ControlTarget>([
  'detune',
  'mix',
  'sub',
  'noise',
  'fmRatio',
  'fmIndex',
  'wavePosition',
  'stringPosition',
  'stringDamping',
  'stringDecay',
  'stringSympathy',
]);
export const recordedControl = (target: ControlTarget) => !synthOnly.has(target);

export function changeInstrumentSource(patch: Patch, id: string): Patch {
  const next = { ...patch };
  delete next.userInstrument;
  if (!id) {
    delete next.recordedBank;
    return next;
  }
  next.recordedBank = id;
  if (next.lfoTarget === 'wavePosition') next.lfoTarget = 'cutoff';
  const fallback: Record<(typeof MACROS)[number], SoundTarget> = {
    heat: 'cutoff',
    motion: 'chorus',
    space: 'reverb',
    edge: 'drive',
  };
  next.mappings = { ...next.mappings };
  for (const macro of MACROS) {
    if (recordedControl(next.mappings[macro].target)) continue;
    const target = fallback[macro];
    next.mappings[macro] = { target, min: 0, max: 1 };
    next[macro] = getControl(next, target);
  }
  let { xTarget, yTarget } = next.visual;
  if (!recordedControl(xTarget)) xTarget = yTarget === 'cutoff' ? 'resonance' : 'cutoff';
  if (!recordedControl(yTarget)) yTarget = xTarget === 'resonance' ? 'cutoff' : 'resonance';
  next.visual = { ...next.visual, xTarget, yTarget };
  return next;
}

// Beat position, MIDI key, duration in beats, strike velocity. These short performances
// audition each sampled instrument in its own register and on the kit's mapped pads.
const recordingRoomPhrases: Record<string, [number, number, number, number][]> = {
  'room-upright': [
    [0, 50, 1.45, 72], [0.025, 57, 1.4, 54], [0.047, 60, 1.37, 62],
    [0.08, 65, 0.9, 87], [1, 67, 0.44, 70], [1.53, 69, 0.42, 110],
    [2, 48, 1.6, 74], [2.028, 55, 1.55, 59], [2.05, 64, 1.52, 78],
    [2.08, 67, 1.48, 99],
  ],
  'pocket-bass': [
    [0, 40, 0.65, 91], [0.78, 40, 0.15, 51], [1, 40, 0.4, 101],
    [1.53, 43, 0.36, 80], [2, 45, 0.71, 89], [2.8, 43, 0.18, 57],
    [3, 40, 0.75, 98],
  ],
  'studio-room-kit': [
    [0, 36, 0.6, 115], [0, 42, 0.35, 81], [0.53, 42, 0.31, 56],
    [1, 38, 0.68, 110], [1, 42, 0.34, 82], [1.54, 42, 0.28, 63],
    [1.77, 38, 0.13, 47], [2, 36, 0.58, 100], [2, 42, 0.32, 77],
    [2.52, 36, 0.36, 72], [2.54, 46, 0.43, 65], [3, 38, 0.64, 116],
    [3, 51, 0.9, 86], [3.55, 44, 0.28, 78],
  ],
};

export function recordedAudition(patch: Patch) {
  const bank = recordedBankInfo(patch.recordedBank, patch.userInstrument);
  if (!bank?.zones.length) return;
  if (patch.userInstrument) {
    return {
      bpm: 100,
      notes: sampleAuditionPoints(patch.userInstrument).map((strike, i) => ({
        note: strike.note,
        velocity: strike.velocity / 127,
        start: i,
        length: 0.75,
      })),
    };
  }
  const phrase = recordingRoomPhrases[bank.id];
  if (phrase) {
    return {
      bpm: 104,
      notes: phrase.map(([start, note, length, velocity]) => ({
        start, note, length, velocity: velocity / 127,
      })),
    };
  }
  const root = bank.zones.reduce(
    (best, zone) => (Math.abs(zone.root - 60) < Math.abs(best - 60) ? zone.root : best),
    bank.zones[0].root,
  );
  const layers = bank.zones
    .filter((zone) => zone.root === root)
    .sort((a, b) => a.lowVelocity - b.lowVelocity);
  return {
    bpm: 100,
    notes: layers.map((z, index) => ({
      note: root,
      velocity: Math.round((z.lowVelocity + z.highVelocity) / 2) / 127,
      start: index,
      length: 0.75,
    })),
  };
}
