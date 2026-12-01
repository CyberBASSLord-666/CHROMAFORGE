import { TRACK_LIMIT } from './trackLimit';
import { bounded, record } from '../model/types';
import type { StudioState } from './model';
import type { ArrangementClock } from './tempoClock';
import type { EffectSampler } from '../audio/effectAutomation';

import { effectAddressValue, isEffectTarget, mixBase, mixControls, mixTargets, type MixTarget, type MixAddress } from './mixTargets';
import type { ChannelSettings } from './channelSettings';
export { mixBase, type MixTarget, type MixAddress } from './mixTargets';

export interface MixPoint {
  beat: number;
  value: number;
  /** End value of an incoming ramp when a time edit splices two different levels. */
  incomingValue?: number;
  curve: 'hold' | 'linear' | 'exponential';
}
export interface MixLane extends MixAddress {
  points: MixPoint[];
}
export const MIX_LIMITS = {
  beat: 32768,
  // Actual devices contribute several parameters per instance; cap metadata independently
  // of the current registry size and keep the shared point budget authoritative.
  lanes: Math.max(2048, TRACK_LIMIT * mixTargets.filter((t) => mixControls[t].scope === 'track').length),
  points: 512,
  total: 4096,
} as const;
export const mixRange = (target: MixTarget): [number, number] => [
  mixControls[target].min,
  mixControls[target].max,
];
export function mixKey({ target, trackId, effectId }: MixAddress) {
  return effectId === undefined ? target + '/' + (trackId ?? '')
    : target + '/' + JSON.stringify([trackId, effectId]);
}
/** The same envelope and original knot identities drive live windows, range
 * pre-roll and offline renders. A captured control yields to its live value. */
export function mixEffectSampler(studio: StudioState, trackId: string,
  include: (lane: MixLane) => boolean = () => true): EffectSampler | undefined {
  const lanes = studio.automation?.filter(lane => lane.trackId === trackId && isEffectTarget(lane.target) && include(lane));
  if (!lanes?.length) return undefined;
  const map = new Map(lanes.map(lane => [JSON.stringify([lane.effectId, lane.target.split('/')[2]]), lane]));
  const get = (id: string, key: string) => map.get(JSON.stringify([id, key]));
  const sample: EffectSampler = (id, key, beat) => {
    const lane = get(id, key);
    return lane ? mixValueAt(lane.points, beat, mixBase(studio, lane)) : undefined;
  };
  sample.points = (id, key) => get(id, key)?.points ?? [];
  return sample;
}
/** Deliberate device deletion is an undoable edit that also removes its lanes.
 * Imported documents are validated strictly instead of silently pruning. */
export function pruneDeviceAutomation(studio: StudioState): StudioState {
  if (!studio.automation?.some(lane => isEffectTarget(lane.target))) return studio;
  const tracks = new Map(studio.tracks.map(track => [track.id, track]));
  return { ...studio, automation: studio.automation.filter(lane => !isEffectTarget(lane.target) ||
    effectAddressValue(tracks.get(lane.trackId!)?.devices?.effects, lane) !== undefined) };
}
export function parseMixLanes(raw: unknown, trackIds: Set<string>,
  tracks?: readonly { id: string; devices?: ChannelSettings }[]): MixLane[] {
  if (!Array.isArray(raw) || raw.length > MIX_LIMITS.lanes)
    throw Error(`Studio supports up to ${MIX_LIMITS.lanes} mixer automation lanes.`);
  const addresses = new Set<string>();
  let total = 0;
  return raw.map((value) => {
    const l = record(value),
      target = l.target as MixTarget;
    if (typeof target !== 'string' || !Object.hasOwn(mixControls, target))
      throw Error('Unknown mixer automation target.');
    let trackId: string | undefined;
    if (mixControls[target].scope === 'track') {
      if (typeof l.trackId !== 'string' || !trackIds.has(l.trackId))
        throw Error('Mixer automation refers to a missing track.');
      trackId = l.trackId;
    } else if (l.trackId !== undefined)
      throw Error('Global mixer automation cannot specify a track.');
    let effectId: string | undefined;
    if (isEffectTarget(target)) {
      if (typeof l.effectId !== 'string' || !l.effectId.trim() || l.effectId.length > 160)
        throw Error('Device automation requires an existing device identity.');
      effectId = l.effectId;
      if (tracks && effectAddressValue(tracks.find(track => track.id === trackId)?.devices?.effects,
        { target, trackId, effectId }) === undefined)
        throw Error('Device automation refers to a missing device or parameter.');
    } else if (l.effectId !== undefined) throw Error('Only device automation can specify a device.');
    const k = mixKey({ target, trackId, effectId });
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
      if (v.curve !== 'hold' && v.curve !== 'linear' && v.curve !== 'exponential')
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
    return { target, ...(trackId ? { trackId } : {}), ...(effectId ? { effectId } : {}), points };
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
  return { ...studio, automation: parseMixLanes(next, new Set(studio.tracks.map((t) => t.id)), studio.tracks) };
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
/** Signed log-domain interpolation preserves the exact curve on seeks and time edits,
 * including bipolar pan/EQ lanes and true zero endpoints. */
function interpolate(a: MixPoint, b: MixPoint, beat: number) {
  const end = b.incomingValue ?? b.value;
  const fraction = (beat - a.beat) / (b.beat - a.beat);
  if (fraction === 0) return a.value;
  if (fraction === 1) return end;
  if (a.curve === 'exponential') {
    const startLog = Math.asinh(a.value / 0.05);
    return 0.05 * Math.sinh(startLog + fraction * (Math.asinh(end / 0.05) - startLog));
  }
  return a.value + fraction * (end - a.value);
}
export function mixValueAt(points: MixPoint[], beat: number, base: number) {
  const i = pointIndex(points, beat),
    a = points[i],
    b = points[i + 1];
  if (!a) return base;
  if (!b || a.curve === 'hold') return a.value;
  return interpolate(a, b, beat);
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
  convert?: (value: number) => number,
) {
  const native = (value: number) => scale * (convert ? convert(value) : value);
  const start = at(from),
    points = lane.points;
  param.cancelAndHoldAtTime(start);
  param.setValueAtTime(native(mixValueAt(points, Math.min(from, until), base)), start);
  let i = pointIndex(points, from) + 1,
    left = from;
  while (i < points.length && left < until) {
    const point = points[i],
      prev = points[i - 1],
      end = Math.min(point.beat, until);
    if (prev && prev.curve !== 'hold') {
      const ramp = (beat: number) =>
        param.linearRampToValueAtTime(native(interpolate(prev, point, beat)), at(beat));
      // Native linear segments avoid exponentialRamp's positive-only restriction.
      // Griding against original endpoints keeps seeks and range exports consistent.
      const segments = prev.curve === 'exponential' || convert ? 48 : 1;
      let step = Math.max(
        1,
        Math.floor(((left - prev.beat) / (point.beat - prev.beat)) * segments) + 1,
      );
      const through = (beat: number) => {
        for (; step < segments; step++) {
          const split = prev.beat + ((point.beat - prev.beat) * step) / segments;
          if (split >= beat) break;
          ramp(split);
        }
        ramp(beat);
        if (step < segments && prev.beat + ((point.beat - prev.beat) * step) / segments === beat)
          step++;
      };
      clock.changes(left, end, (mark) => {
        if (mark.beat > left) through(mark.beat);
      });
      through(end);
      if (
        point.beat <= until &&
        point.incomingValue !== undefined &&
        point.incomingValue !== point.value
      )
        param.setValueAtTime(native(point.value), at(point.beat));
    } else if (point.beat <= until) param.setValueAtTime(native(point.value), at(point.beat));
    left = end;
    i++;
  }
}

/** The delay node measures seconds. Its musical division can hold while its
 * duration changes under a tempo ramp, including before or after the envelope. */
export function scheduleEchoDivision(
  param: AudioParam,
  lane: MixLane,
  base: number,
  from: number,
  until: number,
  clock: ArrangementClock,
  at: (beat: number) => number,
) {
  const points = lane.points;
  let last = (60 * mixValueAt(points, from, base)) / clock.bpmAt(from);
  param.cancelAndHoldAtTime(at(from));
  param.setValueAtTime(last, at(from));
  let left = from;
  for (let i = pointIndex(points, from); left < until; i++) {
    const a = points[i],
      b = points[i + 1],
      end = Math.min(until, b?.beat ?? until);
    const valueAt = (beat: number) =>
      a && b && a.curve !== 'hold' ? interpolate(a, b, beat) : (a?.value ?? base);
    const writeAt = (beat: number) => {
      const value = valueAt(beat),
        before = (60 * value) / clock.bpmAt(beat, 'left'),
        after = (60 * value) / clock.bpmAt(beat);
      if (before !== last) param.linearRampToValueAtTime(before, at(beat));
      // Anchor each side of a tempo change; a later linear ramp must never
      // reach backward through a section that previously held a fixed delay.
      else param.setValueAtTime(before, at(beat));
      if (after !== before) param.setValueAtTime(after, at(beat));
      last = after;
    };
    const divisions = a?.curve === 'exponential' && b ? 48 : 1;
    let step =
      divisions > 1
        ? Math.max(1, Math.floor(((left - a.beat) / (b.beat - a.beat)) * divisions) + 1)
        : 1;
    const through = (beat: number) => {
      while (step < divisions) {
        const split = a.beat + ((b.beat - a.beat) * step) / divisions;
        if (split >= beat) break;
        writeAt(split);
        step++;
      }
      writeAt(beat);
      if (step < divisions && a.beat + ((b.beat - a.beat) * step) / divisions === beat) step++;
    };
    clock.changes(left, end, (mark) => {
      if (mark.beat > left) through(mark.beat);
    });
    through(end);
    if (b && b.beat === end) {
      const after = (60 * b.value) / clock.bpmAt(end);
      if (after !== last) param.setValueAtTime(after, at(end));
      last = after;
    }
    left = end;
  }
}

/** Commit one drawing or recorded fader pass. Only points inside the written
 * range are replaced. A split into a pre-existing ramp preserves its incoming
 * level right up to the first written beat. */
export function writeMixGesture(
  studio: StudioState,
  address: MixAddress,
  captured: MixPoint[],
): StudioState {
  if (!captured.length) return studio;
  const points = [...new Map(captured.map((p) => [p.beat, p])).values()].sort(
    (a, b) => a.beat - b.beat,
  );
  const key = mixKey(address);
  const lanes = studio.automation ?? [];
  const original = lanes.find((l) => mixKey(l) === key)?.points ?? [];
  const first = points[0],
    last = points[points.length - 1];
  const before = pointIndex(original, first.beat);
  const prior = original[original[before]?.beat === first.beat ? before - 1 : before];
  if (prior && prior.curve !== 'hold') {
    const exact = original.find((p) => p.beat === first.beat);
    const incoming =
      exact?.incomingValue ?? mixValueAt(original, first.beat, mixBase(studio, address));
    if (incoming !== first.value) points[0] = { ...first, incomingValue: incoming };
  }
  const next = [
    ...original.filter((p) => p.beat < first.beat),
    ...points,
    ...original.filter((p) => p.beat > last.beat),
  ];
  return {
    ...studio,
    automation: parseMixLanes(
      [...lanes.filter((l) => mixKey(l) !== key), { ...address, points: next }],
      new Set(studio.tracks.map((t) => t.id)),
      studio.tracks,
    ),
  };
}
