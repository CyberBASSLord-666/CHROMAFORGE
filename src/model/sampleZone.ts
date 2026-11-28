import type { UserInstrument, UserZone } from './userInstrument';
export function matchedUserZone(
  bank: UserInstrument,
  key: number,
  velocity: number,
): UserZone | undefined {
  let best: UserZone | undefined;
  for (const zone of bank.zones) {
    if (
      key < zone.lowKey ||
      key > zone.highKey ||
      velocity < zone.lowVelocity ||
      velocity > zone.highVelocity
    )
      continue;
    if (
      !best ||
      Math.abs(key - zone.root) < Math.abs(key - best.root) ||
      (Math.abs(key - zone.root) === Math.abs(key - best.root) && zone.root < best.root)
    )
      best = zone;
  }
  return best;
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
      const zone = matchedUserZone(bank, key, velocity);
      if (!zone) continue;
      const cost =
        128 * Math.abs(key - zone.root) +
        Math.abs(velocity - (zone.lowVelocity + zone.highVelocity) / 2);
      if (cost < (matches.get(zone)?.cost ?? Infinity))
        matches.set(zone, { strike: { note: key, velocity }, cost });
    }
  const ordered = [...matches.values()]
    .map((m) => m.strike)
    .sort((a, b) => a.note - b.note || a.velocity - b.velocity);
  const strikes =
    ordered.length <= 6
      ? ordered
      : Array.from({ length: 6 }, (_, i) => ordered[Math.round((i * (ordered.length - 1)) / 5)]);
  if (Object.isFrozen(bank)) auditions.set(bank, strikes);
  return strikes;
}
