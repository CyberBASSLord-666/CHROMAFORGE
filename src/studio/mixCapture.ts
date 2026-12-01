import type { StudioState } from './model';
import { neutralChannel } from './channelSettings';
import { defaultRouting, directRoute } from './routing';
import { effectAddresses, isEffectTarget, mixBase, mixControls, mixTargets, type MixAddress } from './mixTargets';
import { effectParameterDescriptors, type TrackEffect } from './trackEffects';
import {
  MIX_LIMITS, mixKey, mixValueAt, parseMixLanes, type MixLane, type MixPoint,
} from './mixAutomation';

export type MixWriteMode = 'write' | 'latch';
export type MixCaptureTransport = 'arrangement' | 'scene';
export interface MixCaptureOptions {
  mode: MixWriteMode;
  /** Omit only for Latch: each supported control is armed on its first movement. */
  addresses?: MixAddress[];
}
export interface MixTake {
  transport: MixCaptureTransport;
  start: number;
  end: number;
  lanes: MixLane[];
}
export interface MixCaptureState {
  mode: 'idle' | 'recording' | 'review';
  writeMode?: MixWriteMode;
  transport?: MixCaptureTransport;
  preview?: StudioState;
  take?: MixTake;
  lanes: number;
  points: number;
  message?: string;
}
const EPS = 1e-7;
/** Never relax this error budget to fit a busy performance into the project. */
export const MIX_CAPTURE_TOLERANCE = 0.001;
const RAW_LIMIT = 32768;
const RAW_LANE_LIMIT = 4096;

export function mixAddresses(studio: StudioState): MixAddress[] {
  return [...mixTargets.filter(target => !isEffectTarget(target)).flatMap((target) => mixControls[target].scope === 'global'
    ? [{ target }]
    : studio.tracks.map((track) => ({ target, trackId: track.id }))),
    ...studio.tracks.flatMap(track => effectAddresses(track.id, track.devices?.effects))];
}
function sameExcept(a: object, b: object, allowed: Set<string>) {
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])]
    .every((key) => allowed.has(key) || x[key] === y[key]);
}
const studioFields = new Set(['masterGain', 'tracks', 'routing']);
const trackFields = new Set(['gain', 'pan', 'devices', 'route']);
const routeFields = new Set(['echo', 'room']);
const insertFields = new Set<string>([...mixTargets.filter((target) => Object.hasOwn(neutralChannel, target)), 'effects']);
const globalFields = new Set(mixTargets.filter((target) => mixControls[target].scope === 'global'));
/** A gesture may change numeric controls, but never the identity, order, bypass,
 * routing, or switch settings that determine the running audio graph. */
function sameEffectStructure(a: readonly TrackEffect[] = [], b: readonly TrackEffect[] = []): boolean {
  if (a === b) return true;
  return a.length === b.length && a.every((effect, index) => {
    const next = b[index];
    if (effect.kind !== next.kind) return false;
    const allowed = new Set(effectParameterDescriptors(effect).map(parameter => parameter.key));
    if (effect.kind === 'rack') allowed.add('chains');
    if (!sameExcept(effect, next, allowed)) return false;
    if (effect.kind !== 'rack' || next.kind !== 'rack') return true;
    return effect.chains.length === next.chains.length && effect.chains.every((chain, i) =>
      sameExcept(chain, next.chains[i], new Set(['gain', 'pan', 'effects'])) &&
      sameEffectStructure(chain.effects, next.chains[i].effects));
  });
}
/** Identity checks avoid repeatedly comparing large sample payloads. Changes to
 * instruments, routing topology, bypass, mutes or song structure are not a fader pass. */
export function sameMixStructure(a: StudioState, b: StudioState) {
  if (!sameExcept(a, b, studioFields) || a.tracks.length !== b.tracks.length ||
      !sameExcept(a.routing ?? defaultRouting, b.routing ?? defaultRouting, globalFields))
    return false;
  return a.tracks.every((track, i) => {
    const next = b.tracks[i];
    return sameExcept(track, next, trackFields) &&
      sameExcept(track.route ?? directRoute, next.route ?? directRoute, routeFields) &&
      sameExcept(track.devices ?? neutralChannel, next.devices ?? neutralChannel, insertFields) &&
      sameEffectStructure(track.devices?.effects, next.devices?.effects);
  });
}

/** Vertical-error RDP keeps the two endpoints and bounds the error at every
 * captured sample. The recorded segments are linear, so the bound also holds
 * between samples. Iteration avoids stack growth on a long irregular gesture. */
export function simplifyMixCapture(points: MixPoint[], range: number): MixPoint[] {
  if (points.length < 3) return points.map((p) => ({ ...p }));
  const tolerance = range * MIX_CAPTURE_TOLERANCE;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const pending: [number, number][] = [[0, points.length - 1]];
  while (pending.length) {
    const [first, last] = pending.pop()!;
    const a = points[first], b = points[last];
    let largest = tolerance, split = -1;
    for (let i = first + 1; i < last; i++) {
      const point = points[i];
      const expected = a.value + (b.value - a.value) * (point.beat - a.beat) / (b.beat - a.beat);
      const error = Math.abs(point.value - expected);
      if (error > largest) { largest = error; split = i; }
    }
    if (split !== -1) {
      keep[split] = 1;
      pending.push([first, split], [split, last]);
    }
  }
  return points.filter((_, i) => keep[i]).map((p) => ({ ...p }));
}

/** Replace exactly [first, end). Restore the original outgoing curve at end,
 * including when both boundaries cut through a signed exponential envelope. */
function spliceRecordedLane(studio: StudioState, lane: MixLane, end: number): MixLane {
  const old = studio.automation?.find((l) => mixKey(l) === mixKey(lane))?.points ?? [];
  const base = mixBase(studio, lane);
  const start = lane.points[0].beat;
  const before = old.filter((p) => p.beat < start);
  const captured = lane.points.filter((p) => p.beat < end).map((p) => ({ ...p }));
  if (!captured.length) throw Error('Move a mixer control before finishing the take.');
  const prior = before.at(-1);
  if (prior && prior.curve !== 'hold') {
    const exact = old.find((p) => p.beat === start);
    captured[0].incomingValue = exact?.incomingValue ?? mixValueAt(old, start, base);
  }
  const oldEnd = old.find((p) => p.beat === end);
  const oldLeft = old.filter((p) => p.beat <= end).at(-1);
  const recordedEnd = mixValueAt(lane.points, end, captured.at(-1)!.value);
  const seam: MixPoint = {
    beat: end,
    value: oldEnd?.value ?? mixValueAt(old, end, base),
    incomingValue: recordedEnd,
    curve: oldEnd?.curve ?? oldLeft?.curve ?? 'hold',
  };
  return { ...lane, points: [...before, ...captured, seam, ...old.filter((p) => p.beat > end)] };
}

/** Pure, all-or-nothing edit: callers add this result to their history once. */
export function applyMixTake(studio: StudioState, take: MixTake, offset = 0): StudioState {
  if (!Number.isFinite(offset) || offset < 0 || !Number.isFinite(take.start) ||
      !Number.isFinite(take.end) || take.start < 0 || take.end <= take.start ||
      take.end + offset > MIX_LIMITS.beat || !take.lanes.length)
    throw Error('The mixer take has no valid recorded range.');
  const captured = parseMixLanes(take.lanes, new Set(studio.tracks.map((t) => t.id)), studio.tracks);
  for (const lane of captured)
    if (lane.points[0].beat < take.start || lane.points.at(-1)!.beat > take.end)
      throw Error('A mixer point lies outside the recorded take.');
  const replacements = new Map(captured.map((lane) => {
    const shifted = { ...lane, points: lane.points.map((p) => ({ ...p, beat: p.beat + offset })) };
    return [mixKey(lane), spliceRecordedLane(studio, shifted, take.end + offset)] as const;
  }));
  const untouched = (studio.automation ?? []).filter((l) => !replacements.has(mixKey(l)));
  return { ...studio, automation: parseMixLanes(
    [...untouched, ...replacements.values()], new Set(studio.tracks.map((t) => t.id)), studio.tracks,
  ) };
}

export class MixCapture {
  private state: MixCaptureState = { mode: 'idle', lanes: 0, points: 0 };
  private listeners = new Set<() => void>();
  private original?: StudioState;
  private armed?: Set<string>;
  private captured = new Map<string, MixLane>();
  private observedBeat = 0;
  private startBeat = 0;
  private rawCount = 0;
  get source() { return this.original; }
  get active() { return this.state.mode === 'recording'; }
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  private publish(state: MixCaptureState) {
    this.state = state;
    for (const fn of this.listeners) fn();
  }
  overrides(address: MixAddress) {
    return this.active && this.captured.has(mixKey(address));
  }
  start(source: StudioState, beat: number, transport: MixCaptureTransport, options: MixCaptureOptions) {
    if (this.state.mode !== 'idle') throw Error('Apply or discard the previous mixer take first.');
    if (!Number.isFinite(beat) || beat < 0 || beat >= MIX_LIMITS.beat)
      throw Error('Start capture at a valid song position.');
    const available = new Set(mixAddresses(source).map(mixKey));
    if (options.addresses?.some((address) => !available.has(mixKey(address))) ||
        (options.addresses && !options.addresses.length) ||
        (options.mode === 'write' && !options.addresses?.length))
      throw Error('Choose a mixer lane before starting Write mode.');
    this.original = source;
    this.armed = options.addresses && new Set(options.addresses.map(mixKey));
    this.captured.clear();
    this.rawCount = 0;
    this.startBeat = this.observedBeat = beat;
    if (options.mode === 'write') for (const address of options.addresses!) {
      this.captured.set(mixKey(address), { ...address,
        points: [{ beat, value: mixBase(source, address), curve: 'linear' }] });
      this.rawCount++;
    }
    this.publish({ mode: 'recording', writeMode: options.mode, transport, preview: source,
      lanes: this.captured.size, points: this.rawCount });
  }
  /** A scheduler heartbeat supplies the last heard position. Stationary values
   * consume no points; the next movement adds a hold anchor at this position. */
  advance(beat: number) {
    if (!this.active) return;
    if (!Number.isFinite(beat) || beat + EPS < this.observedBeat) {
      this.finish(this.observedBeat, 'Capture finished before the transport position changed.');
      return;
    }
    if (beat >= MIX_LIMITS.beat) {
      this.finish(MIX_LIMITS.beat, 'Capture reached the supported song length.');
      return;
    }
    this.observedBeat = beat;
  }
  edit(next: StudioState, beat: number) {
    if (!this.active || !this.state.preview) throw Error('Start mixer capture during playback first.');
    const previous = this.state.preview;
    if (!sameMixStructure(previous, next))
      throw Error('Finish mixer capture before changing instruments, routing, bypass, mutes or song structure.');
    if (!Number.isFinite(beat) || beat + EPS < this.observedBeat) {
      this.finish(this.observedBeat, 'Capture finished before a transport seek.');
      return false;
    }
    const changes = mixAddresses(previous).filter((address) => mixBase(previous, address) !== mixBase(next, address));
    if (changes.some((address) => this.armed && !this.armed.has(mixKey(address))))
      throw Error('This take records only the selected mixer lane. Use All moved controls in Latch mode to record several controls.');
    for (const address of changes) {
      const value = mixBase(next, address), control = mixControls[address.target];
      if (!Number.isFinite(value) || value < control.min || value > control.max)
        throw Error('A mixer control is outside its supported range.');
    }
    if (this.rawCount + changes.length * 2 > RAW_LIMIT || beat >= MIX_LIMITS.beat ||
        changes.some((address) => (this.captured.get(mixKey(address))?.points.length ?? 0) + 2 > RAW_LANE_LIMIT)) {
      this.finish(Math.min(this.observedBeat, MIX_LIMITS.beat), 'Capture reached its event limit. Review this pass, then record another.');
      return false;
    }
    for (const address of changes) {
      const key = mixKey(address), value = mixBase(next, address);
      let lane = this.captured.get(key);
      if (!lane) { lane = { ...address, points: [] }; this.captured.set(key, lane); }
      const prior = lane.points.at(-1);
      const holdAt = Math.min(this.observedBeat, beat - 1e-6);
      if (prior && holdAt > prior.beat + EPS) {
        lane.points.push({ beat: holdAt, value: prior.value, curve: 'linear' });
        this.rawCount++;
      }
      const point: MixPoint = { beat, value, curve: 'linear' };
      if (lane.points.at(-1)?.beat === beat) lane.points[lane.points.length - 1] = point;
      else { lane.points.push(point); this.rawCount++; }
    }
    // Pointer events can arrive more often than scheduler heartbeats.
    this.observedBeat = Math.max(this.observedBeat, beat);
    this.publish({ ...this.state, preview: next, lanes: this.captured.size, points: this.rawCount });
    return true;
  }
  finish(beat: number, message?: string) {
    if (!this.active) return;
    const end = Math.min(MIX_LIMITS.beat, Math.max(this.startBeat, Number.isFinite(beat) ? beat : this.observedBeat));
    let lanes: MixLane[] = [];
    for (const lane of this.captured.values()) {
      const points = lane.points.filter((p) => p.beat < end);
      if (!points.length) continue;
      points.push({ beat: end, value: points.at(-1)!.value, curve: 'hold' });
      const control = mixControls[lane.target];
      lanes.push({ ...lane, points: simplifyMixCapture(points, control.max - control.min) });
    }
    if (!lanes.length || end - this.startBeat < EPS) {
      this.discard('No mixer movement was recorded.');
      return;
    }
    // Never silently coarsen an intricate gesture. Keep a valid common prefix
    // if a take exceeds the project's lane or total point budget.
    let acceptedEnd = end;
    for (const lane of lanes)
      if (lane.points.length > MIX_LIMITS.points - 2)
        acceptedEnd = Math.min(acceptedEnd, lane.points[MIX_LIMITS.points - 3].beat);
    if (lanes.reduce((n, lane) => n + lane.points.length + 2, 0) > MIX_LIMITS.total) {
      const boundaries = lanes.flatMap((lane) => lane.points.map((p) => p.beat)).sort((a, b) => a - b);
      acceptedEnd = Math.min(acceptedEnd, boundaries[Math.max(0, MIX_LIMITS.total - 2 * lanes.length - 1)]);
    }
    if (acceptedEnd < end) {
      lanes = lanes.flatMap((lane) => {
        const points = lane.points.filter((p) => p.beat < acceptedEnd);
        if (!points.length) return [];
        points.push({ beat: acceptedEnd, value: mixValueAt(lane.points, acceptedEnd, points[0].value), curve: 'hold' });
        return [{ ...lane, points }];
      });
      message = 'This detailed pass reached the automation point limit. The earlier part is ready to review; no curve was flattened to fit.';
    }
    if (!lanes.length || acceptedEnd - this.startBeat < EPS) {
      this.discard('The mixer take is too short to keep.');
      return;
    }
    const take: MixTake = { transport: this.state.transport!, start: this.startBeat, end: acceptedEnd, lanes };
    this.publish({ mode: 'review', writeMode: this.state.writeMode, transport: take.transport,
      take, lanes: lanes.length, points: lanes.reduce((n, lane) => n + lane.points.length, 0), message });
  }
  discard(message?: string) {
    this.original = undefined;
    this.armed = undefined;
    this.captured.clear();
    this.rawCount = 0;
    this.publish({ mode: 'idle', lanes: 0, points: 0, message });
  }
}
