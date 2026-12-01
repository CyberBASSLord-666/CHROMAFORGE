import { tempoClock } from '../studio/tempoClock';
import { parseChannelSettings, type ChannelSettings } from '../studio/channelSettings';
import { parseClipEnvelope, parseClipPanEnvelope, MAX_TIMELINE_ENVELOPE_POINTS, type ClipGainPoint, type ClipPanPoint } from './clipEnvelope';
import { parsePunchRange, type PunchRange } from './punch';
import { parsePicture, type PictureReference } from './picture';
import { parseNativePrint, type NativePrint } from '../native/print';
import { newId } from '../model/types';
import { parseCompGroups, pruneGroups, type CompGroup } from './linkedComp';

export interface TimelineAsset {
  id: string;
  name: string;
  bytes: number;
  sampleRate: number;
  channels: 1 | 2;
  frames: number;
  duration: number;
}
export interface TempoPoint {
  /** BPM just before the next marker, reached linearly over beats. */
  rampTo?: number;
  beat: number;
  bpm: number;
}
export interface WarpMarker {
  /** End / start BPM of a linear tempo ramp captured with this source segment. */
  tempoRatio?: number;
  beat: number;
  second: number;
}
export interface TimelineTake {
  nativePrint?: NativePrint;
  id: string;
  name: string;
  assetId: string;
  startBeat: number;
  warp: WarpMarker[];
}
export interface CompSection {
  volumeEnvelope?: ClipGainPoint[];
  panEnvelope?: ClipPanPoint[];
  id: string;
  takeId: string;
  startBeat: number;
  endBeat: number;
}
export interface TimelineTrack {
  /** Comp and clip pan feed these inserts; the track level is post-insert. */
  devices?: ChannelSettings;
  id: string;
  name: string;
  gain: number;
  pan: number;
  panLaw?: 'constant-power-balance';
  mute: boolean;
  /** A Studio print placed on an otherwise unused Timeline participates in the
   * linked master only when unmuted. An isolated stem can still include it. */
  studioPrint?: true;
  solo: boolean;
  takes: TimelineTake[];
  sections: CompSection[];
}
export interface TimelineState {
  punch?: PunchRange;
  picture?: PictureReference;
  compGroups?: CompGroup[];
  version: 1;
  lengthBeats: number;
  tempo: TempoPoint[];
  tracks: TimelineTrack[];
  assets: TimelineAsset[];
}
export const TIMELINE_LIMITS = {
  tracks: 64,
  takesPerTrack: 64,
  sectionsPerTrack: 8192,
  markersPerTake: 1024,
  tempoPoints: 512,
  lengthBeats: 65536,
  assets: 128,
  assetBytes: 512 * 1024 * 1024,
  totalAssetBytes: 1792 * 1024 * 1024,
  duration: 7200,
} as const;
const eps = 1e-8;
function range(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    throw Error('Invalid ' + label + '.');
  return value;
}
function integer(v: unknown, min: number, max: number, label: string) {
  const n = range(v, min, max, label);
  if (!Number.isInteger(n)) throw Error('Invalid ' + label + '.');
  return n;
}
function name(v: unknown, label: string, max = 160): string {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw Error('Invalid ' + label + '.');
  return v;
}
function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('Invalid timeline data.');
  return v as Record<string, unknown>;
}
function array(v: unknown, max: number, label: string): unknown[] {
  if (!Array.isArray(v) || v.length > max) throw Error('Invalid or oversized ' + label + '.');
  return v;
}
function flag(v: unknown, label: string): boolean {
  if (typeof v !== 'boolean') throw Error('Invalid ' + label + '.');
  return v;
}
function unique(ids: string[], label: string) {
  if (new Set(ids).size !== ids.length) throw Error('Duplicate ' + label + '.');
}

export const DEFAULT_TIMELINE_BEATS = 64;
export function emptyTimeline(bpm = 120): TimelineState {
  return {
    version: 1,
    lengthBeats: DEFAULT_TIMELINE_BEATS,
    tempo: [{ beat: 0, bpm: range(bpm, 20, 400, 'tempo') }],
    tracks: [],
    assets: [],
  };
}
export const takeEnd = (take: TimelineTake) =>
  take.startBeat + take.warp[take.warp.length - 1].beat;
export function tempoAtBeat(beat: number, tempo: TempoPoint[]): number {
  return tempoClock(tempo).bpmAt(beat);
}
export function beatToSeconds(beat: number, tempo: TempoPoint[]): number {
  return tempoClock(tempo).secondsAt(beat);
}
export function secondsToBeat(seconds: number, tempo: TempoPoint[]): number {
  return tempoClock(tempo).beatAt(seconds);
}
/** Beat is absolute session position. Markers use take-relative beats and absolute source seconds. */
export function sourceAtBeat(take: TimelineTake, beat: number): number {
  const markers = take.warp,
    b = beat - take.startBeat;
  if (b <= 0) return markers[0].second;
  let low = 0,
    high = markers.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >>> 1;
    if (markers[mid].beat <= b) low = mid;
    else high = mid;
  }
  const a = markers[low],
    z = markers[high];
  if (b >= z.beat) return z.second;
  const phase = (b - a.beat) / (z.beat - a.beat);
  const ratio = (a.tempoRatio ?? 1) - 1;
  const fraction = ratio ? Math.log1p(ratio * phase) / Math.log1p(ratio) : phase;
  return a.second + fraction * (z.second - a.second);
}
/** Retain the original curve between two cuts by restricting each recorded
 * linear-BPM interval to its new start and end tempos. */
export function sliceTakeWarp(take: TimelineTake, from: number, to: number): WarpMarker[] {
  if (from === take.startBeat && to === takeEnd(take)) return take.warp;
  const near = (a: number, b: number) => Math.abs(a-b) <= Number.EPSILON * 16 * Math.max(1,Math.abs(a),Math.abs(b));
  const anchors = [from, ...take.warp.map(m => take.startBeat + m.beat)
    .filter(b => b > from && b < to && !near(b, from) && !near(b, to)), to];
  let index = 0;
  return anchors.map((beat, i) => {
    while (index + 1 < take.warp.length && (take.startBeat + take.warp[index+1].beat < beat || near(take.startBeat + take.warp[index+1].beat,beat))) index++;
    const mark = take.warp[index], next = take.warp[index+1];
    let ratio = 1;
    if (mark.tempoRatio && next && i + 1 < anchors.length) {
      const value = (b: number) => 1 + (mark.tempoRatio! - 1) * (b - take.startBeat - mark.beat) / (next.beat - mark.beat);
      ratio = value(anchors[i+1]) / value(beat);
    }
    return {beat: beat-from, second: sourceAtBeat(take,beat), ...(Math.abs(ratio-1) > 1e-12 ? {tempoRatio:ratio} : {})};
  });
}
export function parseTimelineAsset(value: unknown): TimelineAsset {
  const a = object(value),
    id = name(a.id, 'asset ID', 64);
  if (!/^[0-9a-f]{64}$/.test(id)) throw Error('Invalid audio asset hash.');
  const sampleRate = integer(a.sampleRate, 8000, 192000, 'sample rate');
  const frames = integer(a.frames, 1, sampleRate * TIMELINE_LIMITS.duration, 'audio frame count');
  const duration = range(a.duration, Number.MIN_VALUE, TIMELINE_LIMITS.duration, 'asset duration');
  if (Math.abs(frames / sampleRate - duration) > 1 / sampleRate + eps)
    throw Error('Audio duration and frame count disagree.');
  return {
    id,
    name: name(a.name, 'asset name', 512),
    bytes: integer(a.bytes, 1, TIMELINE_LIMITS.assetBytes, 'asset size'),
    sampleRate,
    channels: integer(a.channels, 1, 2, 'channel count') as 1 | 2,
    frames,
    duration,
  };
}
export function parseTimeline(value: unknown): TimelineState {
  const s = object(value);
  if (s.version !== 1) throw Error('Unsupported timeline format.');
  const lengthBeats = range(s.lengthBeats, 1, TIMELINE_LIMITS.lengthBeats, 'timeline length');
  const tempo = array(s.tempo, TIMELINE_LIMITS.tempoPoints, 'tempo map').map((row) => {
    const x = object(row);
    return {
      beat: range(x.beat, 0, lengthBeats, 'tempo position'),
      bpm: range(x.bpm, 20, 400, 'tempo'),
      ...(x.rampTo === undefined ? {} : {rampTo: range(x.rampTo, 20, 400, 'ramp end tempo')}),
    };
  });
  if (tempo.at(-1)?.rampTo !== undefined) throw Error('A tempo ramp needs a following marker.');
  if (tempo[0]?.beat !== 0 || tempo.some((p, i) => i > 0 && p.beat <= tempo[i - 1].beat))
    throw Error('The tempo map must start at zero and move forward.');
  if (beatToSeconds(lengthBeats, tempo) > TIMELINE_LIMITS.duration + 1e-6)
    throw Error('The timeline must fit within two hours at the chosen tempos.');
  const assets = array(s.assets, TIMELINE_LIMITS.assets, 'asset pool').map(parseTimelineAsset);
  unique(
    assets.map((a) => a.id),
    'asset ID',
  );
  if (assets.reduce((n, a) => n + a.bytes, 0) > TIMELINE_LIMITS.totalAssetBytes)
    throw Error('Timeline audio exceeds 1.75 GiB.');
  const assetsById = new Map(assets.map((a) => [a.id, a]));
  let envelopePoints = 0;
  const tracks = array(s.tracks, TIMELINE_LIMITS.tracks, 'track list').map((v) => {
    const t = object(v);
    const takes = array(t.takes, TIMELINE_LIMITS.takesPerTrack, 'take lanes').map((v) => {
      const k = object(v),
        assetId = name(k.assetId, 'source ID'),
        asset = assetsById.get(assetId);
      if (!asset) throw Error('A take references missing asset metadata.');
      const startBeat = range(k.startBeat, 0, lengthBeats, 'take start');
      const warp = array(k.warp, TIMELINE_LIMITS.markersPerTake, 'warp map').map((v) => {
        const m = object(v);
        return {
          beat: range(m.beat, 0, lengthBeats - startBeat + eps, 'warp beat'),
          second: range(m.second, 0, asset.duration + eps, 'warp source position'),
          ...(m.tempoRatio === undefined ? {} : {tempoRatio: range(m.tempoRatio, 0.04999999, 20.000001, 'recorded ramp ratio')}),
        };
      });
      if (
        warp.length < 2 ||
        warp[0].beat !== 0 ||
        warp.some((m, i) => i > 0 && (m.beat <= warp[i - 1].beat || m.second <= warp[i - 1].second))
      )
        throw Error(
          'Warp markers must start at relative beat zero and advance in time and source seconds.',
        );
      return {
        id: name(k.id, 'take ID'),
        ...(k.nativePrint === undefined ? {} : { nativePrint: parseNativePrint(k.nativePrint) }),
        name: name(k.name, 'take name'),
        assetId,
        startBeat,
        warp,
      };
    });
    unique(
      takes.map((k) => k.id),
      'take ID',
    );
    const takeById = new Map(takes.map((k) => [k.id, k]));
    const sections = array(t.sections, TIMELINE_LIMITS.sectionsPerTrack, 'comp sections')
      .map((v) => {
        const c = object(v),
          takeId = name(c.takeId, 'comp take ID'),
          take = takeById.get(takeId);
        if (!take) throw Error('A comp section references a missing take.');
        const startBeat = range(
          c.startBeat,
          take.startBeat - eps,
          Math.min(lengthBeats, takeEnd(take)) + eps,
          'comp start',
        );
        const endBeat = range(
          c.endBeat,
          startBeat,
          Math.min(lengthBeats, takeEnd(take)) + eps,
          'comp end',
        );
        if (endBeat <= startBeat) throw Error('A comp section needs positive length.');
        const duration = assetsById.get(take.assetId)!.duration;
        const volumeEnvelope = c.volumeEnvelope === undefined
          ? undefined : parseClipEnvelope(c.volumeEnvelope, duration);
        const panEnvelope = c.panEnvelope === undefined ? undefined : parseClipPanEnvelope(c.panEnvelope, duration);
        envelopePoints += (volumeEnvelope?.length ?? 0) + (panEnvelope?.length ?? 0);
        if (envelopePoints > MAX_TIMELINE_ENVELOPE_POINTS) throw Error('The Timeline exceeds its clip envelope point limit.');
        return { id: name(c.id, 'section ID'), takeId, startBeat, endBeat,
          ...(volumeEnvelope?.length ? { volumeEnvelope } : {}),
          ...(panEnvelope?.length ? { panEnvelope } : {}),
        };
      })
      .sort((a, b) => a.startBeat - b.startBeat);
    unique(
      sections.map((c) => c.id),
      'section ID',
    );
    if (sections.some((c, i) => i > 0 && c.startBeat < sections[i - 1].endBeat - eps))
      throw Error('Comp sections on the same track overlap.');
    if (t.panLaw !== undefined && t.panLaw !== 'stereo-pan' && t.panLaw !== 'constant-power-balance')
      throw Error('Invalid track pan law.');
    if (t.studioPrint !== undefined && t.studioPrint !== true)
      throw Error('Invalid Studio print marker.');
    return {
      id: name(t.id, 'track ID'),
      ...(t.devices === undefined ? {} : { devices: parseChannelSettings(t.devices) }),
      name: name(t.name, 'track name'),
      gain: range(t.gain, 0, 2, 'track gain'),
      pan: range(t.pan, -1, 1, 'track pan'),
      ...(t.panLaw === 'constant-power-balance' ? { panLaw: 'constant-power-balance' as const } : {}),
      mute: flag(t.mute, 'track mute'),
      ...(t.studioPrint === true ? { studioPrint: true as const } : {}),
      solo: flag(t.solo, 'track solo'),
      takes,
      sections,
    };
  });
  unique(
    tracks.map((t) => t.id),
    'track ID',
  );
  const compGroups = s.compGroups === undefined ? [] : parseCompGroups(s.compGroups, tracks);
  return {
    version: 1,
    ...(s.punch === undefined ? {} : { punch: parsePunchRange(s.punch, lengthBeats) }),
    lengthBeats,
    tempo,
    assets,
    tracks,
    ...(s.picture === undefined ? {} : { picture: parsePicture(s.picture) }),
    ...(compGroups.length ? { compGroups } : {}),
  };
}
export function newTimelineTrack(name: string): TimelineTrack {
  return { id: newId(), name, gain: 1, pan: 0, mute: false, solo: false, takes: [], sections: [] };
}
export function addTimelineTrack(
  s: TimelineState,
  label = 'Audio ' + (s.tracks.length + 1),
): TimelineState {
  return parseTimeline({ ...s, tracks: [...s.tracks, newTimelineTrack(label)] });
}
export function setTimelineTrack(s: TimelineState, t: TimelineTrack): TimelineState {
  if (!s.tracks.some((k) => k.id === t.id)) throw Error('This track is no longer available.');
  return parseTimeline({ ...s, tracks: s.tracks.map((k) => (k.id === t.id ? t : k)) });
}
/** Replace only the chosen range: preserve and split surviving material on both sides. */
export function compRange(
  t: TimelineTrack,
  takeId: string,
  startBeat: number,
  endBeat: number,
  id = newId(),
  envelopes?: Pick<CompSection, 'volumeEnvelope' | 'panEnvelope'>,
): TimelineTrack {
  const take = t.takes.find((k) => k.id === takeId);
  if (
    !take ||
    !Number.isFinite(startBeat) ||
    !Number.isFinite(endBeat) ||
    endBeat <= startBeat ||
    startBeat < take.startBeat - eps ||
    endBeat > takeEnd(take) + eps
  )
    throw Error('Select a range covered by this take.');
  const sections: CompSection[] = [];
  for (const c of t.sections) {
    if (c.endBeat <= startBeat || c.startBeat >= endBeat) {
      sections.push(c);
      continue;
    }
    const left = c.startBeat < startBeat,
      right = c.endBeat > endBeat;
    if (left) sections.push({ ...c, endBeat: startBeat, id: c.id === id ? newId() : c.id });
    if (right)
      sections.push({ ...c, startBeat: endBeat, id: left || c.id === id ? newId() : c.id });
  }
  sections.push({ id, takeId, startBeat, endBeat, ...(envelopes?.volumeEnvelope?.length ? {volumeEnvelope: envelopes.volumeEnvelope} : {}),
    ...(envelopes?.panEnvelope?.length ? {panEnvelope: envelopes.panEnvelope} : {}),
  });
  sections.sort((a, b) => a.startBeat - b.startBeat);
  return { ...t, sections };
}
export function splitSection(t: TimelineTrack, id: string, beat: number): TimelineTrack {
  const section = t.sections.find((c) => c.id === id);
  if (!section || !Number.isFinite(beat) || beat <= section.startBeat || beat >= section.endBeat)
    throw Error('Place the cursor inside the section to split it.');
  return {
    ...t,
    sections: t.sections.flatMap((c) =>
      c.id === id
        ? [
            { ...c, endBeat: beat },
            { ...c, id: newId(), startBeat: beat },
          ]
        : [c],
    ),
  };
}
function fitSessionEnd(s: TimelineState, end: number) {
  const rounded = Math.ceil(end / 4) * 4;
  return Math.max(
    s.lengthBeats,
    beatToSeconds(rounded, s.tempo) <= TIMELINE_LIMITS.duration ? rounded : end,
  );
}
export function addTimelineTake(
  s: TimelineState,
  trackId: string | null,
  input: TimelineAsset,
  startBeat: number,
  takeId?: string,
): TimelineState {
  const asset = parseTimelineAsset(input);
  range(startBeat, 0, TIMELINE_LIMITS.lengthBeats, 'recording start');
  let t = trackId ? s.tracks.find((t) => t.id === trackId) : s.tracks[0];
  if (trackId && !t) throw Error('The take destination was removed.');
  if (!t) t = newTimelineTrack('Audio 1');
  const startTime = beatToSeconds(startBeat, s.tempo),
    end = secondsToBeat(startTime + asset.duration, s.tempo);
  if (end > TIMELINE_LIMITS.lengthBeats)
    throw Error('This take exceeds the timeline length limit.');
  const clock = tempoClock(s.tempo);
  const anchors = [startBeat, ...s.tempo.filter(p => p.beat > startBeat && p.beat < end).map(p => p.beat), end];
  const warp = anchors.map((beat, i): WarpMarker => {
    const next = anchors[i + 1];
    const ratio = next === undefined ? 1 : clock.bpmAt(next, 'left') / clock.bpmAt(beat);
    return {
      beat: beat - startBeat,
      second: next === undefined ? asset.duration : clock.secondsAt(beat) - startTime,
      ...(Math.abs(ratio - 1) > 1e-12 ? {tempoRatio: ratio} : {}),
    };
  });
  const take: TimelineTake = {
    id: takeId ?? newId(),
    name: asset.name.slice(0, 160),
    assetId: asset.id,
    startBeat,
    warp,
  };
  const updated = compRange({ ...t, takes: [...t.takes, take] }, take.id, startBeat, end);
  const old = s.assets.find((a) => a.id === asset.id);
  if (
    old &&
    (old.frames !== asset.frames ||
      old.bytes !== asset.bytes ||
      old.channels !== asset.channels ||
      old.sampleRate !== asset.sampleRate)
  )
    throw Error('Audio metadata disagrees with this existing asset.');
  return parseTimeline({
    ...s,
    lengthBeats: fitSessionEnd(s, end),
    assets: old ? s.assets : [...s.assets, asset],
    tracks: s.tracks.length ? s.tracks.map((k) => (k.id === t!.id ? updated : k)) : [updated],
  });
}

function findTrack(s: TimelineState, id: string): TimelineTrack {
  const t = s.tracks.find((k) => k.id === id);
  if (!t) throw Error('Choose an audio track.');
  return t;
}
function findTake(track: TimelineTrack, id: string): TimelineTake {
  const take = track.takes.find((k) => k.id === id);
  if (!take) throw Error('Choose a take lane.');
  return take;
}
export function changeComp(
  s: TimelineState,
  trackId: string,
  takeId: string,
  start: number,
  end: number,
  replaceId?: string,
): TimelineState {
  const track = findTrack(s, trackId);
  if (replaceId && !track.sections.some((c) => c.id === replaceId))
    throw Error('Choose an existing comp section.');
  const prior = replaceId
    ? { ...track, sections: track.sections.filter((c) => c.id !== replaceId) }
    : track;
  const previous = track.sections.find((c) => c.id === replaceId && c.takeId === takeId);
  return setTimelineTrack(s, compRange(prior, takeId, start, end, replaceId, previous));
}
export function moveTimelineTake(
  s: TimelineState,
  trackId: string,
  takeId: string,
  newStart: number,
): TimelineState {
  const track = findTrack(s, trackId),
    take = findTake(track, takeId);
  range(newStart, 0, TIMELINE_LIMITS.lengthBeats, 'lane start');
  if (newStart === take.startBeat) return s;
  const delta = newStart - take.startBeat,
    updated = { ...take, startBeat: newStart },
    end = takeEnd(updated);
  if (end > TIMELINE_LIMITS.lengthBeats) throw Error('The moved take exceeds the timeline.');
  let next = {
    ...track,
    takes: track.takes.map((k) => (k.id === takeId ? updated : k)),
    sections: track.sections.filter((c) => c.takeId !== takeId),
  };
  for (const c of track.sections)
    if (c.takeId === takeId)
      next = compRange(next, takeId, c.startBeat + delta, c.endBeat + delta, c.id, c);
  return setTimelineTrack({ ...s, lengthBeats: fitSessionEnd(s, end) }, next);
}
/** A natural warp segment stores the ratio between its ending and starting
 * tempos. Divide the underlying linear-in-beat tempo when inserting a marker. */
function splitWarpRatio(ratio: number, fraction: number) {
  const left = 1 + (ratio - 1) * fraction;
  return { left, right: ratio / left };
}
function withWarpRatio(marker: WarpMarker, ratio: number): WarpMarker {
  range(ratio, 0.04999999, 20.000001, 'recorded ramp ratio');
  const { tempoRatio: _curve, ...point } = marker;
  return Math.abs(ratio - 1) > 1e-12 ? { ...point, tempoRatio: ratio } : point;
}
function commonWarpRatio(left: WarpMarker, middle: WarpMarker, right: WarpMarker) {
  const leftRatio = left.tempoRatio ?? 1;
  const combined = leftRatio * (middle.tempoRatio ?? 1);
  const fraction = (middle.beat - left.beat) / (right.beat - left.beat);
  // Two pieces of a single BPM ramp agree at their shared beat. An intentional
  // change of slope needs its middle marker; removing that bend gives a straight segment.
  if (combined >= 0.04999999 && combined <= 20.000001 &&
      Math.abs(splitWarpRatio(combined, fraction).left - leftRatio) < 1e-10 * Math.max(1, leftRatio))
    return combined;
}
export function changeWarpMarker(
  s: TimelineState,
  trackId: string,
  takeId: string,
  index: number | null,
  point: WarpMarker | null,
): TimelineState {
  const t = findTrack(s, trackId),
    take = findTake(t, takeId),
    warp = take.warp.slice();
  if (index !== null && (!Number.isInteger(index) || !warp[index]))
    throw Error('Choose a warp marker.');
  if (index === null && !point) throw Error('Choose a warp marker.');
  if (!point) {
    if (index === 0 || index === warp.length - 1)
      throw Error('The first and last warp markers are required.');
    const i = index!, left = warp[i-1], removed = warp[i];
    if (left.tempoRatio !== undefined || removed.tempoRatio !== undefined)
      warp[i-1] = withWarpRatio(left, commonWarpRatio(left, removed, warp[i+1]) ?? 1);
    warp.splice(i, 1);
  } else if (index === null) {
    if (point.beat <= 0 || point.beat >= warp[warp.length - 1].beat)
      throw Error('Place the new marker between the first and last markers.');
    const i = warp.findIndex(m => m.beat >= point.beat);
    if (i < 1 || warp[i].beat === point.beat) throw Error('Choose a distinct warp marker beat.');
    const left = warp[i-1];
    const shape = splitWarpRatio(left.tempoRatio ?? 1, (point.beat-left.beat)/(warp[i].beat-left.beat));
    warp[i-1] = withWarpRatio(left, shape.left);
    warp.splice(i, 0, withWarpRatio(point, point.tempoRatio ?? shape.right));
  } else {
    const original = warp[index];
    if (point.beat === original.beat && point.second === original.second &&
        (point.tempoRatio === undefined || point.tempoRatio === original.tempoRatio)) return s;
    const left = warp[index-1], right = warp[index+1];
    const common = left && right && (left.tempoRatio !== undefined || original.tempoRatio !== undefined)
      ? commonWarpRatio(left, original, right) : undefined;
    if (common !== undefined && point.beat > left.beat && point.beat < right.beat) {
      const shape = splitWarpRatio(common, (point.beat-left.beat)/(right.beat-left.beat));
      warp[index-1] = withWarpRatio(left,shape.left);
      warp[index] = withWarpRatio(point,point.tempoRatio ?? shape.right);
    } else {
      warp[index] = withWarpRatio(point,point.tempoRatio ?? original.tempoRatio ?? 1);
    }
  }
  const next = { ...take, warp },
    end = takeEnd(next);
  const previousEnd = takeEnd(take);
  const sections = t.sections.flatMap((c, i) => {
    if (c.takeId !== takeId) return [c];
    if (c.startBeat >= end) return [];
    const followsEnd = Math.abs(c.endBeat - previousEnd) <= eps;
    const newEnd = followsEnd
      ? Math.min(end, t.sections[i + 1]?.startBeat ?? end)
      : Math.min(c.endBeat, end);
    return [{ ...c, endBeat: newEnd }];
  });
  return setTimelineTrack(
    { ...s, lengthBeats: fitSessionEnd(s, end) },
    { ...t, takes: t.takes.map((k) => (k.id === takeId ? next : k)), sections },
  );
}
export function changeTempoPoint(
  s: TimelineState,
  index: number | null,
  point: TempoPoint | null,
): TimelineState {
  const tempo = s.tempo.slice();
  if (index !== null && (!Number.isInteger(index) || !tempo[index]))
    throw Error('Choose a tempo point.');
  if (!point) {
    if (!index) throw Error('The initial tempo point is required.');
    tempo.splice(index, 1);
    const last = tempo.at(-1)!;
    if (last.rampTo !== undefined) tempo[tempo.length - 1] = {beat: last.beat, bpm: last.bpm};
  } else if (index === null) tempo.push({ ...point });
  else {
    if (index === 0 && point.beat !== 0)
      throw Error('The initial tempo point must stay at beat zero.');
    if (tempo[index].beat === point.beat && tempo[index].bpm === point.bpm && tempo[index].rampTo === point.rampTo) return s;
    tempo[index] = { ...point };
  }
  tempo.sort((a, b) => a.beat - b.beat);
  if (tempo.at(-1)?.rampTo !== undefined) throw Error('Add a later tempo point before setting a ramp end BPM.');
  return parseTimeline({ ...s, tempo });
}
export function setTimelineLength(s: TimelineState, lengthBeats: number): TimelineState {
  let used = s.tempo[s.tempo.length - 1].beat;
  for (const t of s.tracks) for (const take of t.takes) used = Math.max(used, takeEnd(take));
  if (lengthBeats + eps < used)
    throw Error(
      'The session must include its last take and tempo point (beat ' +
        Number(used.toFixed(3)) +
        ').',
    );
  return parseTimeline({ ...s, lengthBeats });
}

function pruneUnreferenced(s: TimelineState, tracks: TimelineTrack[]): TimelineState {
  const used = new Set(tracks.flatMap((t) => t.takes.map((k) => k.assetId)));
  return parseTimeline({
    ...s,
    tracks,
    compGroups: pruneGroups(s.compGroups, tracks),
    assets: s.assets.filter((a) => used.has(a.id)),
  });
}
export function removeTimelineTrack(s: TimelineState, id: string): TimelineState {
  findTrack(s, id);
  return pruneUnreferenced(
    s,
    s.tracks.filter((t) => t.id !== id),
  );
}
export function removeTimelineTake(s: TimelineState, trackId: string, id: string): TimelineState {
  const track = findTrack(s, trackId);
  findTake(track, id);
  return pruneUnreferenced(
    s,
    s.tracks.map((t) =>
      t.id !== trackId
        ? t
        : {
            ...t,
            takes: t.takes.filter((k) => k.id !== id),
            sections: t.sections.filter((c) => c.takeId !== id),
          },
    ),
  );
}
