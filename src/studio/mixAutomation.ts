import { TRACK_LIMIT } from './trackLimit';
import { bounded, record } from '../model/types';
import type { StudioState } from './model';
import type { ArrangementClock } from './tempoClock';

export type MixTarget = 'gain' | 'pan' | 'masterGain' | 'crossfader';
export interface MixAddress {
  target: MixTarget;
  trackId?: string;
}
export interface MixPoint {
  beat: number;
  value: number;
  /** End value of an incoming ramp when a time edit splices two different levels. */
  incomingValue?: number;
  curve: 'hold' | 'linear';
}
export interface MixLane extends MixAddress {
  points: MixPoint[];
}
export const MIX_LIMITS = {
  beat: 32768,
  lanes: TRACK_LIMIT * 2 + 2,
  points: 512,
  total: 4096,
} as const;
export const mixRange = (target: MixTarget): [number, number] =>
  target === 'pan' ? [-1, 1] : [0, target === 'masterGain' ? 1.5 : 1];
export function mixKey({ target, trackId }: MixAddress) {
  return target + '/' + (trackId ?? '');
}
export function parseMixLanes(raw: unknown, trackIds: Set<string>): MixLane[] {
  if (!Array.isArray(raw) || raw.length > MIX_LIMITS.lanes)
    throw Error(`Studio supports up to ${MIX_LIMITS.lanes} mixer automation lanes.`);
  const addresses = new Set<string>();
  let total = 0;
  return raw.map((value) => {
    const l = record(value),
      target = l.target;
    if (target !== 'gain' && target !== 'pan' && target !== 'masterGain' && target !== 'crossfader')
      throw Error('Unknown mixer automation target.');
    let trackId: string | undefined;
    if (target === 'gain' || target === 'pan') {
      if (typeof l.trackId !== 'string' || !trackIds.has(l.trackId))
        throw Error('Mixer automation refers to a missing track.');
      trackId = l.trackId;
    } else if (l.trackId !== undefined)
      throw Error('Global mixer automation cannot specify a track.');
    const k = mixKey({ target, trackId });
    if (addresses.has(k)) throw Error('Duplicate mixer automation lane.');
    addresses.add(k);
    if (
      !Array.isArray(l.points) ||
      !l.points.length ||
      l.points.length > MIX_LIMITS.points ||
      (total += l.points.length) > MIX_LIMITS.total
    )
      throw Error('Use 1–512 points per mixer lane and up to 4,096 points overall.');
    const [lo, hi] = mixRange(target);
    let prior = -1;
    const points = l.points.map((p): MixPoint => {
      const v = record(p),
        beat = bounded(v.beat, 0, MIX_LIMITS.beat, 'mixer point beat');
      if (beat <= prior) throw Error('Mixer points must have distinct beats in ascending order.');
      prior = beat;
      if (v.curve !== 'hold' && v.curve !== 'linear')
        throw Error('Invalid mixer point interpolation.');
      return {
        beat,
        value: bounded(v.value, lo, hi, 'mixer point value'),
        curve: v.curve,
        ...(v.incomingValue === undefined
          ? {}
          : { incomingValue: bounded(v.incomingValue, lo, hi, 'incoming mixer level') }),
      };
    });
    return { target, ...(trackId ? { trackId } : {}), points };
  });
}
export function editMixPoint(
  studio: StudioState,
  address: MixAddress,
  original: number | null,
  point: MixPoint | null,
): StudioState {
  const lanes = studio.automation ?? [],
    key = mixKey(address),
    current = lanes.find((l) => mixKey(l) === key);
  if (original !== null && !current?.points.some((p) => p.beat === original))
    throw Error('The selected mixer point has changed.');
  const points = (current?.points ?? []).filter((p) => p.beat !== original);
  if (point) {
    if (points.some((p) => Math.abs(p.beat - point.beat) < 1e-8))
      throw Error('This beat already contains a point. Select it to edit its value.');
    points.push(point);
    points.sort((a, b) => a.beat - b.beat);
  }
  const next = lanes.filter((l) => l !== current);
  if (points.length) next.push({ ...address, points });
  if (!next.length) {
    const { automation: _removed, ...rest } = studio;
    return rest;
  }
  return { ...studio, automation: parseMixLanes(next, new Set(studio.tracks.map((t) => t.id))) };
}
export function mixBase(studio: StudioState, addr: MixAddress) {
  if (addr.target === 'masterGain') return studio.masterGain;
  if (addr.target === 'crossfader') return studio.routing?.crossfader ?? 0.5;
  const track = studio.tracks.find((t) => t.id === addr.trackId);
  return addr.target === 'pan' ? (track?.pan ?? 0) : (track?.gain ?? 1);
}
function pointIndex(points: MixPoint[], beat: number) {
  let lo = 0,
    hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].beat <= beat) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
export function mixValueAt(points: MixPoint[], beat: number, base: number) {
  const i = pointIndex(points, beat),
    a = points[i],
    b = points[i + 1];
  if (!a) return base;
  if (!b || a.curve === 'hold') return a.value;
  return a.value + (((b.incomingValue ?? b.value) - a.value) * (beat - a.beat)) / (b.beat - a.beat);
}
/** Native automation events follow the musical beat grid, including tempo
 * changes inside a ramp. On seek, chase the exact value of an in-flight ramp. */
export function scheduleMixLane(
  param: AudioParam,
  lane: MixLane,
  base: number,
  from: number,
  until: number,
  clock: ArrangementClock,
  at: (beat: number) => number,
  scale = 1,
) {
  const start = at(from),
    points = lane.points;
  param.cancelAndHoldAtTime(start);
  param.setValueAtTime(scale * mixValueAt(points, Math.min(from, until), base), start);
  let i = pointIndex(points, from) + 1,
    left = from;
  while (i < points.length && left < until) {
    const point = points[i],
      prev = points[i - 1],
      end = Math.min(point.beat, until);
    if (prev?.curve === 'linear') {
      const ramp = (beat: number) =>
        param.linearRampToValueAtTime(
          scale *
            (prev.value +
              (((point.incomingValue ?? point.value) - prev.value) * (beat - prev.beat)) /
                (point.beat - prev.beat)),
          at(beat),
        );
      clock.changes(left, end, (mark) => {
        if (mark.beat > left) ramp(mark.beat);
      });
      ramp(end);
      if (
        point.beat <= until &&
        point.incomingValue !== undefined &&
        point.incomingValue !== point.value
      )
        param.setValueAtTime(scale * point.value, at(point.beat));
    } else if (point.beat <= until) param.setValueAtTime(scale * point.value, at(point.beat));
    left = end;
    i++;
  }
}
