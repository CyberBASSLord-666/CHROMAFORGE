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
