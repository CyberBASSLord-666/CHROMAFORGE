import { ArrangementClock } from './tempoClock';
import {stepBeats} from './arrangementStep';
import type {StudioState} from './model';
import type { TempoPoint } from '../timeline/model';

export type TempoMarker = TempoPoint;
export interface MeterMarker {
  beat: number;
  numerator: number;
  denominator: number;
  clocksPerClick?: number;
  thirtySecondsPerQuarter?: number;
}
export interface StudioConductor {
  /** Empty means follow the live project tempo in Arrange. */
  tempo: TempoMarker[];
  meter: MeterMarker[];
  endBeat?: number;
  sourcePpq?: number;
}
export const CONDUCTOR_LIMITS = {
  markers: 2048,
  beat: 32768,
  minBpm: 10,
  maxBpm: 1000,
  numerator: 255,
  denominator: 128,
} as const;
type ClockSource = Pick<StudioState, 'conductor'>;
const commonTime: MeterMarker[] = [{ beat: 0, numerator: 4, denominator: 4 }];
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Invalid Studio conductor.');
  return value as Record<string, unknown>;
}
function number(v: unknown, low: number, high: number, label: string, integer = false): number {
  if (
    typeof v !== 'number' ||
    !Number.isFinite(v) ||
    v < low ||
    v > high ||
    (integer && !Number.isInteger(v))
  )
    throw Error('Invalid ' + label + '.');
  return v;
}
function markers<T extends { beat: number }>(
  raw: unknown,
  label: string,
  read: (p: Record<string, unknown>, beat: number) => T,
): T[] {
  if (!Array.isArray(raw) || raw.length > CONDUCTOR_LIMITS.markers)
    throw Error('Studio accepts up to 2,048 ' + label + ' markers.');
  let previous = -1;
  return raw.map((v, i) => {
    const p = object(v),
      beat = number(p.beat, 0, CONDUCTOR_LIMITS.beat, label + ' marker position');
    if ((i === 0 && beat !== 0) || beat <= previous)
      throw Error('The ' + label + ' map must start at zero and advance in time.');
    previous = beat;
    return read(p, beat);
  });
}
export function parseConductor(value: unknown): StudioConductor {
  const v = object(value);
  return {
    tempo: markers(v.tempo, 'tempo', (p, beat) => ({
      beat,
      bpm: number(
        p.bpm,
        CONDUCTOR_LIMITS.minBpm,
        CONDUCTOR_LIMITS.maxBpm,
        'conductor tempo (10–1,000 BPM)',
      ),
    })),
    meter: markers(v.meter, 'meter', (p, beat) => {
      const numerator = number(p.numerator, 1, CONDUCTOR_LIMITS.numerator, 'meter numerator', true),
        denominator = number(
          p.denominator,
          1,
          CONDUCTOR_LIMITS.denominator,
          'meter denominator',
          true,
        );
      if ((denominator & (denominator - 1)) !== 0)
        throw Error('A meter denominator must be a power of two, up to 128.');
      return {
        beat,
        numerator,
        denominator,
        ...(p.clocksPerClick === undefined
          ? {}
          : { clocksPerClick: number(p.clocksPerClick, 0, 255, 'MIDI metronome clocks', true) }),
        ...(p.thirtySecondsPerQuarter === undefined
          ? {}
          : {
              thirtySecondsPerQuarter: number(
                p.thirtySecondsPerQuarter,
                1,
                255,
                'MIDI notated 32nd notes per quarter',
                true,
              ),
            }),
      };
    }),
    ...(v.endBeat === undefined
      ? {}
      : { endBeat: number(v.endBeat, Number.MIN_VALUE, CONDUCTOR_LIMITS.beat, 'arrangement end') }),
    ...(v.sourcePpq === undefined
      ? {}
      : { sourcePpq: number(v.sourcePpq, 1, 32767, 'source MIDI division', true) }),
  };
}
export function studioTempoMap(studio: ClockSource, bpm: number): TempoMarker[] {
  return studio.conductor?.tempo.length ? studio.conductor.tempo : [{ beat: 0, bpm }];
}
export function studioMeterMap(studio: ClockSource): MeterMarker[] {
  return studio.conductor?.meter.length ? studio.conductor.meter : commonTime;
}
function indexAt<T>(points: T[], x: number, position: (p: T) => number) {
  let lo = 0,
    hi = points.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (position(points[mid]) <= x) lo = mid;
    else hi = mid;
  }
  return lo;
}
const tempoIndex = new WeakMap<TempoMarker[], ArrangementClock>();
function clock(points: TempoMarker[]) {
  let compiled = tempoIndex.get(points);
  if (!compiled) {
    compiled = new ArrangementClock(points);
    tempoIndex.set(points, compiled);
  }
  return compiled;
}
/** Integrate a stepped quarter-note tempo map, retaining constant-time legacy timing.
 * Compiled breakpoints are shared by immutable project snapshots during scheduling. */
export function studioBeatToSeconds(studio: ClockSource, beat: number, bpm: number): number {
  const points = studio.conductor?.tempo;
  if (!points?.length) return (beat * 60) / bpm;
  return clock(points).secondsAt(beat);
}
export function studioSecondsToBeat(studio: ClockSource, seconds: number, bpm: number): number {
  const points = studio.conductor?.tempo;
  if (!points?.length) return (seconds * bpm) / 60;
  return clock(points).beatAt(seconds);
}
const meterIndex = new WeakMap<
  MeterMarker[],
  { start: number; quarterNotesPerBeat: number; bar: number; marker: MeterMarker }[]
>();
function snapWhole(x: number) {
  const rounded = Math.round(x);
  return Math.abs(rounded - x) < 1e-9 ? rounded : x;
}
export function studioBarBeat(studio: ClockSource, position: number) {
  const points = studioMeterMap(studio),
    absolute = Math.max(0, position);
  let map = meterIndex.get(points);
  if (!map) {
    let bar = 1,
      previous = 0,
      barLength = 4;
    map = points.map((marker, i) => {
      if (i) bar += Math.ceil(snapWhole((marker.beat - previous) / barLength));
      // FF58's fourth byte converts MIDI quarter-note ticks into notated 32nds.
      const quarterNotesPerBeat = 32 / ((marker.thirtySecondsPerQuarter ?? 8) * marker.denominator);
      previous = marker.beat;
      barLength = quarterNotesPerBeat * marker.numerator;
      return { start: marker.beat, quarterNotesPerBeat, bar, marker };
    });
    meterIndex.set(points, map);
  }
  const p = map[indexAt(map, absolute, (p) => p.start)],
    { numerator, denominator } = p.marker;
  const elapsed = snapWhole((absolute - p.start) / p.quarterNotesPerBeat),
    bars = Math.floor(snapWhole(elapsed / numerator));
  return {
    bar: p.bar + bars,
    beat: 1 + Math.max(0, elapsed - bars * numerator),
    numerator,
    denominator,
  };
}
/** Count measures intersecting the half-open interval [0, endBeat). */
export function studioBarCount(studio: ClockSource, endBeat: number): number {
  if (endBeat <= 0) return 0;
  const position = studioBarBeat(studio, endBeat);
  return position.bar - (Math.abs(position.beat - 1) < 1e-9 ? 1 : 0);
}
export function arrangementGridEndBeat(
  studio: Pick<StudioState, 'scenes' | 'arrangement'>,
): number {
  const lengths = new Map(studio.scenes.map((s) => [s.id, s.bars]));
  return studio.arrangement.reduce(
    (sum, step) => sum + stepBeats(step,lengths.get(step.sceneId) ?? 0) * step.repeats,
    0,
  );
}
export function arrangementEndBeat(
  studio: Pick<StudioState, 'scenes' | 'arrangement' | 'conductor'> &
    Partial<Pick<StudioState, 'tracks'>>,
): number {
  const grid = arrangementGridEndBeat(studio);
  let end = grid;
  for (const track of studio.tracks ?? []) {
    const last = track.regions?.at(-1);
    if (last) end = Math.max(end, last.startBeat + last.lengthBeats);
  }
  return Math.min(end, studio.conductor?.endBeat ?? end);
}
/** Imported end-of-track timing survives conductor/mixer edits. Editing the musical
 * content reopens the full scene grid so newly added tail notes are playable. */
export function withEditedStudioEnd(previous: StudioState, next: StudioState): StudioState {
  const c = next.conductor;
  if (!c || c.endBeat === undefined || c.endBeat !== previous.conductor?.endBeat) return next;
  const sameArrangement =
    previous.arrangement === next.arrangement ||
    (previous.arrangement.length === next.arrangement.length &&
      previous.arrangement.every(
        (s, i) =>
          s.sceneId === next.arrangement[i].sceneId &&
          s.repeats === next.arrangement[i].repeats &&
          s.beats === next.arrangement[i].beats &&
          s.launch === next.arrangement[i].launch,
      ));
  const sameScenes =
    previous.scenes === next.scenes ||
    (previous.scenes.length === next.scenes.length &&
      previous.scenes.every(
        (s, i) => s.id === next.scenes[i].id && s.bars === next.scenes[i].bars,
      ));
  const sameClips =
    previous.tracks === next.tracks ||
    (previous.tracks.length === next.tracks.length &&
      previous.tracks.every(
        (t, i) =>
          t.id === next.tracks[i].id &&
          t.clips === next.tracks[i].clips &&
          t.regions === next.tracks[i].regions,
      ));
  if (sameArrangement && sameScenes && sameClips) return next;
  const { endBeat: _end, ...conductor } = c;
  return { ...next, conductor };
}
