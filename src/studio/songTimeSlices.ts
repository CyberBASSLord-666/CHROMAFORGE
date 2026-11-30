import { newId } from '../model/types';
import { stepBeats, type ArrangementStep } from './arrangementStep';
import {
  linearRegionLength,
  parseLinearRegions,
  regionsForTrack,
  REGION_MIN_LENGTH,
  type LinearRegion,
} from './linearRegions';
import { mixBase, mixKey, mixValueAt, type MixLane, type MixPoint } from './mixAutomation';
import {
  ARRANGEMENT_LIMIT,
  SCENE_LIMIT,
  type StudioScene,
  type StudioState,
  type StudioTrack,
} from './model';

/** A half-open slice of the old score and the beat where its first sample now belongs. */
export interface Slice {
  from: number;
  to: number;
  at: number;
  /** A detached paste piece may use a different score and needs fresh placement IDs. */
  source?: StudioState;
  detached?: boolean;
}
export const EPS = 1e-9;
export const shifted = (beat: number, s: Slice) =>
  s.at === s.from ? beat : s.at + (beat - s.from);

function markerBefore<T extends { beat: number }>(
  points: T[],
  beat: number,
  inclusive = true,
): T | undefined {
  for (let i = points.length - 1; i >= 0; i--)
    if (points[i].beat < beat || (inclusive && points[i].beat === beat)) return points[i];
}
export function clipTrack(studio: StudioState, track: StudioTrack, slices: Slice[]) {
  const regionCache = new Map<StudioTrack, LinearRegion[]>();
  const ids = new Set<string>();
  const placed: LinearRegion[] = [];
  for (const s of slices) {
    const src = s.source ?? studio;
    const lane = s.source ? src.tracks.find((t) => t.id === track.id) : track;
    if (!lane) continue;
    let originals = regionCache.get(lane);
    if (!originals) {
      originals = regionsForTrack({ ...src, conductor: undefined }, lane);
      regionCache.set(lane, originals);
    }
    for (const [index, r] of originals.entries()) {
      const begin = Math.max(s.from, r.startBeat);
      const finish = Math.min(s.to, r.startBeat + r.lengthBeats);
      if (finish <= begin) continue;
      const period = linearRegionLength(src, lane, r.sceneId);
      const phase = (r.offsetBeats ?? 0) + (begin - r.startBeat);
      const offset = phase % period;
      const seam =
        begin > r.startBeat || (begin === s.from && (s.detached || (s.at > 0 && s.at !== s.from)));
      const clip = lane.clips[r.sceneId];
      const previous = originals[index - 1];
      const continuesLoop =
        previous &&
        !r.restart &&
        !r.offsetBeats &&
        previous.sceneId === r.sceneId &&
        Math.abs(previous.startBeat + previous.lengthBeats - r.startBeat) < EPS &&
        Math.abs(
          ((previous.offsetBeats ?? 0) + previous.lengthBeats) / period -
            Math.round(((previous.offsetBeats ?? 0) + previous.lengthBeats) / period),
        ) < EPS;
      const priorCycle =
        r.priorCycle ||
        (seam &&
          clip.kind === 'synth' &&
          !clip.continuity &&
          (phase >= period || continuesLoop) &&
          clip.phrase.layers.some((l) => (l.events.at(-1)?.beat ?? 0) > period));

      const id = s.source || ids.has(r.id) ? newId() : r.id;
      ids.add(id);
      placed.push({
        id,
        sceneId: r.sceneId,
        startBeat: shifted(begin, s),
        lengthBeats: finish - begin,
        ...(offset ? { offsetBeats: offset } : {}),
        ...(r.restart || seam ? { restart: true as const } : {}),
        ...(priorCycle ? { priorCycle: true as const } : {}),
      });
    }
  }
  const { frozen: _cache, ...source } = track;
  return { ...source, regions: parseLinearRegions(placed, track.clips, studio) };
}

interface Section {
  start: number;
  end: number;
  step: ArrangementStep;
  restart: boolean;
}
export function sectionsOf(studio: StudioState): Section[] {
  const byId = new Map(studio.scenes.map((s) => [s.id, s]));
  const original: Section[] = [];
  let beat = 0;
  for (const step of studio.arrangement) {
    const pass = stepBeats(step, byId.get(step.sceneId)!.bars);
    for (let i = 0; i < step.repeats; i++) {
      original.push({
        start: beat,
        end: beat + pass,
        step,
        restart: !i && step.launch === 'restart',
      });
      beat += pass;
    }
  }
  return original;
}

/** Keep Session sources and their section labels. Clip placements carry the
 * source offsets that an ordinary scene launch cannot represent after a split. */
export function editSections(
  studio: StudioState,
  slices: Slice[],
  requiredEnd: number,
  endCap: number,
  fill?: { scene: StudioScene; start: number },
) {
  let scenes = studio.scenes;
  const byId = new Map(scenes.map((s) => [s.id, s]));
  const arrangement: ArrangementStep[] = [];
  const used = new Set<string>();
  let cursor = 0,
    lastOrigin: string | undefined,
    lastPass = 0;
  function append(
    scene: StudioScene,
    length: number,
    origin: string,
    launch?: ArrangementStep['launch'],
  ) {
    if (length < REGION_MIN_LENGTH)
      throw Error('This edit leaves a scene section shorter than one millionth of a beat.');
    const last = arrangement.at(-1);
    if (
      last &&
      last.sceneId === scene.id &&
      origin === lastOrigin &&
      length === lastPass &&
      last.repeats < 16 &&
      launch !== 'restart'
    ) {
      last.repeats++;
    } else {
      if (arrangement.length >= ARRANGEMENT_LIMIT)
        throw Error('This time edit exceeds the 64-section arrangement limit.');
      const id = used.has(origin) ? newId() : origin;
      used.add(id);
      arrangement.push({
        id,
        sceneId: scene.id,
        repeats: 1,
        ...(length === scene.bars * 4 ? {} : { beats: length }),
        ...(launch ? { launch } : {}),
      });
      lastOrigin = origin;
      lastPass = length;
    }
    cursor += length;
  }
  let rest: StudioScene | undefined;
  function pad(through: number) {
    if (cursor + EPS >= through) return;
    if (!rest) {
      rest = scenes.find((s) => studio.tracks.every((t) => !t.clips[s.id]));
      if (!rest) {
        if (scenes.length >= SCENE_LIMIT)
          throw Error('Free one Session scene to hold the inserted silence.');
        rest = { id: newId(), name: 'Arrangement rest', bars: 8 };
        scenes = [...scenes, rest];
      }
    }
    const origin = newId();
    while (cursor < through - EPS) append(rest, Math.min(rest.bars * 4, through - cursor), origin);
  }
  let appended = false;
  function fillThrough(through: number) {
    if (fill && !appended && through >= fill.start + fill.scene.bars * 4 - EPS) {
      pad(fill.start);
      append(fill.scene, fill.scene.bars * 4, newId());
      appended = true;
    }
    pad(through);
  }
  const sections = new Map<StudioState, Section[]>();
  const copiedIds = new Map<string, string>();
  for (const s of slices) {
    const src = s.source ?? studio;
    let original = sections.get(src);
    if (!original) {
      original = sectionsOf(src);
      sections.set(src, original);
    }
    for (const o of original) {
      const begin = Math.max(o.start, s.from),
        finish = Math.min(o.end, s.to);
      if (finish <= begin) continue;
      const at = shifted(begin, s);
      fillThrough(at);
      const launch = o.step.launch
        ? o.restart && begin === o.start
          ? 'restart'
          : 'continue'
        : undefined;
      let origin = o.step.id;
      if (s.source) {
        if (!copiedIds.has(origin)) copiedIds.set(origin, newId());
        origin = copiedIds.get(origin)!;
      }
      append(byId.get(o.step.sceneId)!, finish - begin, origin, launch);
    }
  }
  // Materialized tracks normally supply their own duration. A trailing gap
  // also belongs to the song when the last sounding region precedes its end.
  if (fill && !appended) fillThrough(fill.start + fill.scene.bars * 4);
  if (endCap < requiredEnd - EPS) fillThrough(requiredEnd);
  return { scenes, arrangement };
}

/** The first marker is a compulsory baseline. A copied/cut piece chases its
 * previous source value at the new downbeat, then keeps its own later markers. */
export function editSteps<T extends { beat: number }>(
  slices: Slice[],
  pointsFor: (slice: Slice) => T[],
): T[] {
  const result: T[] = [];
  const same = (a: T | undefined, b: T) =>
    a &&
    [...new Set([...Object.keys(a), ...Object.keys(b)])]
      .filter((k) => k !== 'beat')
      .every((k) => a[k as keyof T] === b[k as keyof T]);
  for (const s of slices) {
    if (s.to <= s.from) continue;
    const points = pointsFor(s);
    if (!points.length) continue;
    const current = markerBefore(points, s.from)!;
    if (!result.length && s.at > 0) result.push({ ...points[0], beat: 0 });
    if (current.beat === s.from || !same(result.at(-1), current))
      result.push({ ...current, beat: s.at });
    for (const p of points)
      if (p.beat > s.from && p.beat < s.to) result.push({ ...p, beat: shifted(p.beat, s) });
  }
  return result;
}

export function editLane(studio: StudioState, lane: MixLane, slices: Slice[]): MixLane {
  const result: MixPoint[] = [];
  let seam: { beat: number; value: number } | undefined;
  for (const s of slices) {
    if (s.to <= s.from) continue;
    const src = s.source ?? studio;
    const points = s.source
      ? (src.automation?.find((l) => mixKey(l) === mixKey(lane))?.points ?? [])
      : lane.points;
    const base = mixBase(src, lane);
    const exact = points.find((p) => p.beat === s.from);
    const prior = markerBefore(points, s.from);
    const value = mixValueAt(points, s.from, base);
    const curve =
      exact?.curve ?? (prior && points.some((p) => p.beat > s.from) ? prior.curve : 'hold');
    // Freeze the level immediately before a blank interval. Later input is
    // chased independently, including an original jump exactly on the cut.
    if (seam && seam.beat < s.at)
      result.push({ beat: seam.beat, value: seam.value, curve: 'hold' });
    if (exact || seam || s.source || (s.from > 0 && prior)) {
      const incoming =
        seam?.beat === s.at && result.length > 0 && result.at(-1)?.curve !== 'hold' ? seam.value : undefined;
      result.push({
        beat: s.at,
        value,
        curve,
        ...(incoming !== undefined && incoming !== value ? { incomingValue: incoming } : {}),
      });
    }
    for (const p of points)
      if (p.beat > s.from && p.beat < s.to) result.push({ ...p, beat: shifted(p.beat, s) });
    const leftPoint = markerBefore(points, s.to, false);
    const onCut = points.find((p) => p.beat === s.to);
    if (Number.isFinite(s.to))
      seam = {
        beat: shifted(s.to, s),
        value:
          leftPoint && leftPoint.curve !== 'hold'
            ? (onCut?.incomingValue ?? mixValueAt(points, s.to, base))
            : (leftPoint?.value ?? base),
      };
  }
  return { ...lane, points: result };
}
