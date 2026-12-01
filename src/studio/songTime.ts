import { newId } from '../model/types';
import {
  clipTrack,
  editSections,
  editSteps,
  editLane,
  shifted,
  EPS,
  type Slice,
} from './songTimeSlices';
import { hasTempoRamp, spliceTempoMap } from './tempoClock';
export {
  copyStudioSongTime,
  pasteStudioSongTime,
  type StudioTimeClipboard,
} from './songTimeClipboard';
import { arrangementEndBeat, parseConductor } from './conductor';
import {
  parseLinearRegions,
  regionsForTrack,
  REGION_END_LIMIT,
  REGION_MIN_LENGTH,
} from './linearRegions';
import { parseLocators } from './locators';
import { parseMixLanes } from './mixAutomation';
import { ARRANGEMENT_LIMIT, type StudioScene, type StudioState } from './model';

type Operation = 'insert' | 'delete' | 'duplicate';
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
      tracks,
    );
  const previous = studio.conductor;
  const conductor =
    previous &&
    parseConductor({
      ...previous,
      tempo: hasTempoRamp(previous.tempo)
        ? spliceTempoMap(slices.map((s) => ({ ...s, points: previous.tempo })))
        : editSteps(slices, () => previous.tempo),
      meter: editSteps(slices, () => previous.meter),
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
