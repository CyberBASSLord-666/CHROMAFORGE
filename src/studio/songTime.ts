import { newId } from '../model/types';
import { stepBeats, type ArrangementStep } from './arrangementStep';
import { arrangementEndBeat, parseConductor } from './conductor';
import {
  linearRegionLength,
  parseLinearRegions,
  regionsForTrack,
  REGION_END_LIMIT,
  REGION_MIN_LENGTH,
  type LinearRegion,
} from './linearRegions';
import { parseLocators } from './locators';
import { mixBase, mixValueAt, parseMixLanes, type MixLane, type MixPoint } from './mixAutomation';
import {
  ARRANGEMENT_LIMIT,
  SCENE_LIMIT,
  type StudioScene,
  type StudioState,
  type StudioTrack,
} from './model';

type Operation = 'insert' | 'delete' | 'duplicate';
/** A half-open slice of the old score and the beat where its first sample now belongs. */
interface Slice {
  from: number;
  to: number;
  at: number;
}
const EPS = 1e-9;
const shifted = (beat: number, s: Slice) => (s.at === s.from ? beat : s.at + (beat - s.from));

function markerBefore<T extends { beat: number }>(
  points: T[],
  beat: number,
  inclusive = true,
): T | undefined {
  for (let i = points.length - 1; i >= 0; i--)
    if (points[i].beat < beat || (inclusive && points[i].beat === beat)) return points[i];
}
function songSlices(operation: Operation, start: number, end: number): Slice[] {
  if (operation === 'insert')
    return [
      { from: 0, to: start, at: 0 },
      { from: start, to: Infinity, at: end },
    ];
  if (operation === 'delete')
    return [
      { from: 0, to: start, at: 0 },
      { from: end, to: Infinity, at: start },
    ];
  if (operation !== 'duplicate') throw Error('Choose a song time operation.');
  return [
    { from: 0, to: end, at: 0 },
    { from: start, to: end, at: end },
    { from: end, to: Infinity, at: end + (end - start) },
  ];
}

function clipTrack(studio: StudioState, track: StudioTrack, slices: Slice[]) {
  const originals = regionsForTrack({ ...studio, conductor: undefined }, track);
  const ids = new Set<string>();
  const placed: LinearRegion[] = [];
  for (const s of slices)
    for (const [index, r] of originals.entries()) {
      const begin = Math.max(s.from, r.startBeat);
      const finish = Math.min(s.to, r.startBeat + r.lengthBeats);
      if (finish <= begin) continue;
      const period = linearRegionLength(studio, track, r.sceneId);
      const phase = (r.offsetBeats ?? 0) + (begin - r.startBeat);
      const offset = phase % period;
      const seam = begin > r.startBeat || (begin === s.from && s.at > 0 && s.at !== s.from);
      const clip = track.clips[r.sceneId];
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

      const id = ids.has(r.id) ? newId() : r.id;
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
  const { frozen: _cache, ...source } = track;
  return { ...source, regions: parseLinearRegions(placed, track.clips, studio) };
}

interface Section {
  start: number;
  end: number;
  step: ArrangementStep;
  restart: boolean;
}
/** Keep Session sources and their section labels. Clip placements carry the
 * source offsets that an ordinary scene launch cannot represent after a split. */
function editSections(
  studio: StudioState,
  slices: Slice[],
  requiredEnd: number,
  endCap: number,
  fill?: { scene: StudioScene; start: number },
) {
  let scenes = studio.scenes;
  const byId = new Map(scenes.map((s) => [s.id, s]));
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
  for (const s of slices)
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
      append(byId.get(o.step.sceneId)!, finish - begin, o.step.id, launch);
    }
  // Materialized tracks normally supply their own duration. A trailing gap
  // also belongs to the song when the last sounding region precedes its end.
  if (fill && !appended) fillThrough(fill.start + fill.scene.bars * 4);
  if (endCap < requiredEnd - EPS) fillThrough(requiredEnd);
  return { scenes, arrangement };
}

/** The first marker is a compulsory baseline. A copied/cut piece chases its
 * previous source value at the new downbeat, then keeps its own later markers. */
function editSteps<T extends { beat: number }>(points: T[], slices: Slice[]): T[] {
  if (!points.length) return [];
  const result: T[] = [];
  const same = (a: T | undefined, b: T) =>
    a &&
    [...new Set([...Object.keys(a), ...Object.keys(b)])]
      .filter((k) => k !== 'beat')
      .every((k) => a[k as keyof T] === b[k as keyof T]);
  for (const s of slices) {
    if (s.to <= s.from) continue;
    const current = markerBefore(points, s.from)!;
    if (!result.length && s.at > 0) result.push({ ...points[0], beat: 0 });
    if (current.beat === s.from || !same(result.at(-1), current))
      result.push({ ...current, beat: s.at });
    for (const p of points)
      if (p.beat > s.from && p.beat < s.to) result.push({ ...p, beat: shifted(p.beat, s) });
  }
  return result;
}

function editLane(studio: StudioState, lane: MixLane, slices: Slice[]): MixLane {
  const points = lane.points,
    base = mixBase(studio, lane);
  const result: MixPoint[] = [];
  let seam: { beat: number; value: number } | undefined;
  for (const s of slices) {
    if (s.to <= s.from) continue;
    const exact = points.find((p) => p.beat === s.from);
    const prior = markerBefore(points, s.from);
    const value = mixValueAt(points, s.from, base);
    const curve =
      exact?.curve ?? (prior && points.some((p) => p.beat > s.from) ? prior.curve : 'hold');
    // Freeze the level immediately before a blank interval. Later input is
    // chased independently, including an original jump exactly on the cut.
    if (seam && seam.beat < s.at)
      result.push({ beat: seam.beat, value: seam.value, curve: 'hold' });
    if (exact || seam || (s.from > 0 && prior)) {
      const incoming =
        seam?.beat === s.at && result.at(-1)?.curve === 'linear' ? seam.value : undefined;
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
          leftPoint?.curve === 'linear'
            ? (onCut?.incomingValue ?? mixValueAt(points, s.to, base))
            : (leftPoint?.value ?? base),
      };
  }
  return { ...lane, points: result };
}

function editStudioTime(
  studio: StudioState,
  operation: Operation,
  startBeat: number,
  endBeat: number,
  fill?: StudioScene,
): StudioState {
  if (
    !Number.isFinite(startBeat) ||
    !Number.isFinite(endBeat) ||
    startBeat < 0 ||
    endBeat - startBeat < REGION_MIN_LENGTH ||
    endBeat > REGION_END_LIMIT
  )
    throw Error('Choose a positive song range within 32,768 beats.');
  const length = endBeat - startBeat;
  const slices = songSlices(operation, startBeat, endBeat);
  const oldEnd = arrangementEndBeat(studio);
  const requiredEnd = fill
    ? endBeat
    : operation === 'delete'
      ? Math.min(oldEnd, startBeat) + Math.max(0, oldEnd - endBeat)
      : operation === 'insert'
        ? oldEnd > 0 && oldEnd >= startBeat
          ? oldEnd + length
          : oldEnd
        : oldEnd > startBeat
          ? Math.max(endBeat, oldEnd) + length
          : oldEnd;
  if (requiredEnd > REGION_END_LIMIT) throw Error('The edited song exceeds 32,768 beats.');
  // A source file can end partway through its last scene while the audio
  // Timeline continues. Its latent placements must stay behind the new crop.
  const materialSlices =
    studio.conductor?.endBeat !== undefined &&
    endBeat > oldEnd &&
    operation === 'duplicate' &&
    startBeat < oldEnd
      ? [
          { from: 0, to: oldEnd, at: 0 },
          { from: startBeat, to: oldEnd, at: endBeat },
          { from: oldEnd, to: Infinity, at: requiredEnd },
        ]
      : slices;
  const placedTracks = studio.tracks.map((t) => {
    const track = clipTrack(studio, t, materialSlices);
    if (!fill || !track.clips[fill.id]) return track;
    return {
      ...track,
      regions: parseLinearRegions(
        [
          ...track.regions,
          {
            id: newId(),
            sceneId: fill.id,
            startBeat,
            lengthBeats: length,
          },
        ],
        track.clips,
        studio,
      ),
    };
  });
  const regionEnd = placedTracks.reduce((max, track) => {
    const last = track.regions.at(-1);
    return Math.max(max, last ? last.startBeat + last.lengthBeats : 0);
  }, 0);
  const { scenes, arrangement } = editSections(
    studio,
    materialSlices,
    requiredEnd,
    regionEnd,
    fill ? { scene: fill, start: startBeat } : undefined,
  );
  // Keep following the scene chain wherever it already plays the same score.
  // Fractional edits that need source offsets remain independently placed.
  const sceneScore = { ...studio, scenes, arrangement, conductor: undefined };
  const tracks = placedTracks.map((track, i) => {
    if (studio.tracks[i].regions) return track;
    const { regions, ...implicit } = track;
    const derived = regionsForTrack(sceneScore, implicit);
    if (derived.length !== regions.length) return track;
    const identical = derived.every((d, i) => {
      const p = regions[i];
      return (
        d.sceneId === p.sceneId &&
        Math.abs(d.startBeat - p.startBeat) < EPS &&
        Math.abs(d.lengthBeats - p.lengthBeats) < EPS &&
        (p.offsetBeats ?? 0) === 0 &&
        !p.priorCycle &&
        !!d.restart === !!p.restart
      );
    });
    return identical ? implicit : track;
  });
  if (fill)
    return {
      ...studio,
      tracks,
      scenes,
      arrangement,
      ...(studio.conductor?.endBeat === undefined
        ? {}
        : { conductor: { ...studio.conductor, endBeat: requiredEnd } }),
    };
  const ids = new Set<string>();
  const locators =
    studio.locators &&
    parseLocators(
      slices.flatMap((s) =>
        studio
          .locators!.filter((l) => l.beat >= s.from && l.beat < s.to)
          .map((l) => {
            const id = ids.has(l.id) ? newId() : l.id;
            ids.add(id);
            return { ...l, id, beat: shifted(l.beat, s) };
          }),
      ),
    );
  const automation =
    studio.automation &&
    parseMixLanes(
      studio.automation.map((l) =>
        l.points.at(-1)!.beat < startBeat ? l : editLane(studio, l, slices),
      ),
      new Set(tracks.map((t) => t.id)),
    );
  const previous = studio.conductor;
  const conductor =
    previous &&
    parseConductor({
      ...previous,
      tempo: editSteps(previous.tempo, slices),
      meter: editSteps(previous.meter, slices),
      endBeat: previous.endBeat === undefined ? undefined : requiredEnd,
    });
  return {
    ...studio,
    tracks,
    scenes,
    arrangement,
    ...(locators ? { locators } : {}),
    ...(automation ? { automation } : {}),
    ...(conductor ? { conductor } : {}),
  };
}

export function editStudioSongTime(
  studio: StudioState,
  operation: Operation,
  startBeat: number,
  endBeat: number,
): StudioState {
  return editStudioTime(studio, operation, startBeat, endBeat);
}

/** Adding a section from Session should also place the source on independent lanes. */
export function appendSongScene(studio: StudioState, scene: StudioScene): StudioState {
  if (!studio.tracks.some((t) => t.regions)) {
    if (studio.arrangement.length >= ARRANGEMENT_LIMIT)
      throw Error('The arrangement already has 64 sections.');
    return {
      ...studio,
      arrangement: [...studio.arrangement, { id: newId(), sceneId: scene.id, repeats: 1 }],
    };
  }
  const start = arrangementEndBeat(studio);
  return editStudioTime(studio, 'insert', start, start + scene.bars * 4, scene);
}
