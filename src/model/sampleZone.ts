import type { UserInstrument, UserZone } from './userInstrument';
export const USER_LAYER_LIMIT = 8;

/** One nearest recording per layer. A tie goes to the lower root, then the earlier zone. */
export function matchedUserZones(bank: Pick<UserInstrument, 'zones'>, key: number, velocity: number): UserZone[] {
  const winners: UserZone[] = [];
  for (const zone of bank.zones) {
    if (
      key < zone.lowKey || key > zone.highKey ||
      velocity < zone.lowVelocity || velocity > zone.highVelocity
    ) continue;
    const layer = (zone.layer ?? 1) - 1;
    const best = winners[layer];
    const distance = Math.abs(key - zone.root);
    if (!best || distance < Math.abs(key - best.root) ||
        (distance === Math.abs(key - best.root) && zone.root < best.root)) {
      winners[layer] = zone;
    }
  }
  return winners.filter(Boolean);
}

export function matchedUserZone(bank: Pick<UserInstrument, 'zones'>, key: number, velocity: number) {
  return matchedUserZones(bank, key, velocity)[0] as UserZone | undefined;
}

/** Inclusive indices, matching SFZ end/loop_end and the audio renderer. */
export function samplePlaybackFrames(
  zone: Pick<UserZone, 'start' | 'end' | 'loopStart' | 'loopEnd'>,
  frames: number,
) {
  const first = (fraction: number) => Math.floor(fraction * frames + 1e-9);
  const last = (fraction: number) => Math.ceil(fraction * frames - 1e-9) - 1;
  const start = Math.min(frames - 2, first(zone.start ?? 0));
  const end = Math.max(start + 1, Math.min(frames - 1, last(zone.end ?? 1)));
  const loopStart = zone.loopStart === undefined ? start : Math.max(start, first(zone.loopStart));
  const loopEnd = zone.loopEnd === undefined ? end : Math.min(end, last(zone.loopEnd));
  return { start, end, loopStart, loopEnd };
}

interface Strike {
  note: number;
  velocity: number;
}
const auditions = new WeakMap<UserInstrument, Strike[]>();

export function sampleAuditionPoints(bank: UserInstrument): Strike[] {
  const existing = auditions.get(bank);
  if (existing) return existing;
  const matches = new Map<UserZone, { strike: Strike; cost: number }>();
  const velocities = new Set<number>();
  for (const zone of bank.zones) {
    velocities.add(zone.lowVelocity);
    velocities.add(zone.highVelocity);
    velocities.add(Math.round((zone.lowVelocity + zone.highVelocity) / 2));
    if (zone.highVelocity < 127) velocities.add(zone.highVelocity + 1);
    if (zone.lowVelocity > 1) velocities.add(zone.lowVelocity - 1);
  }
  // At most 128 × 127 probe points. Zone membership is constant between the
  // velocity boundaries. This also finds a playable pair in a partially hidden zone.
  for (let key = 0; key < 128; key++)
    for (const velocity of velocities) {
      for (const zone of matchedUserZones(bank, key, velocity)) {
        const cost =
          128 * Math.abs(key - zone.root) +
          Math.abs(velocity - (zone.lowVelocity + zone.highVelocity) / 2);
        if (cost < (matches.get(zone)?.cost ?? Infinity))
          matches.set(zone, { strike: { note: key, velocity }, cost });
      }
    }
  const ordered = [...matches.values()]
    .map((m) => m.strike)
    .sort((a, b) => a.note - b.note || a.velocity - b.velocity)
    .filter((strike, i, all) => i === 0 || strike.note !== all[i - 1].note || strike.velocity !== all[i - 1].velocity);
  const strikes =
    ordered.length <= 6
      ? ordered
      : Array.from({ length: 6 }, (_, i) => ordered[Math.round((i * (ordered.length - 1)) / 5)]);
  if (Object.isFrozen(bank)) auditions.set(bank, strikes);
  return strikes;
}
