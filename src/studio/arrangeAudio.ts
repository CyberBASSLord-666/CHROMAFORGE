import { newId } from '../model/types';
import { groupForTrack, pairTakes, resolvePass } from '../timeline/linkedComp';
import {
  beatToSeconds,
  secondsToBeat,
  sourceAtBeat,
  takeEnd,
  parseTimeline,
  TIMELINE_LIMITS,
  type CompSection,
  type TimelineState,
} from '../timeline/model';
import { studioBeatToSeconds, studioSecondsToBeat } from './conductor';
import type { StudioState } from './model';

// A Timeline take can have its own tempo map. The listener hears both clocks in seconds.
export function audioOnSongGrid(
  studio: StudioState,
  timeline: TimelineState,
  bpm: number,
  beat: number,
) {
  return studioSecondsToBeat(studio, beatToSeconds(beat, timeline.tempo), bpm);
}
export function songOnAudioGrid(
  studio: StudioState,
  timeline: TimelineState,
  bpm: number,
  beat: number,
) {
  return secondsToBeat(studioBeatToSeconds(studio, beat, bpm), timeline.tempo);
}
const tolerance = 1e-7;

export function placeAudioSection(
  timeline: TimelineState,
  trackId: string,
  selected: CompSection,
  targetStart: number,
  targetEnd: number,
  duplicate: boolean,
) {
  if (
    !Number.isFinite(targetStart) ||
    !Number.isFinite(targetEnd) ||
    targetStart < 0 ||
    targetEnd <= targetStart
  )
    throw Error('Choose a start at or after zero and a positive length.');
  const track = timeline.tracks.find((t) => t.id === trackId);
  if (!track?.sections.some((s) => s.id === selected.id))
    throw Error('Select an existing audio region.');
  const group = groupForTrack(timeline, track.id);
  const members = group
    ? resolvePass(timeline, group, track.id, selected.takeId).members
    : [{ track, take: track.takes.find((t) => t.id === selected.takeId) }];
  const placements = new Map<string, { section: CompSection; takeId: string }>();
  const toTime = (beat: number) => beatToSeconds(beat, timeline.tempo);
  const toBeat = (seconds: number) => secondsToBeat(seconds, timeline.tempo);
  const shiftSeconds = toTime(targetStart) - toTime(selected.startBeat);
  const targetMarks = timeline.tempo
    .map((p) => p.beat)
    .filter((b) => b > targetStart && b < targetEnd);
  const nextTracks = timeline.tracks.map((original) => {
    const member = members.find((m) => m.track.id === original.id);
    if (!member) return original;
    const take = member.take;
    const old =
      take &&
      original.sections.find(
        (c) =>
          c.takeId === take.id &&
          Math.abs(c.startBeat - selected.startBeat) < tolerance &&
          Math.abs(c.endBeat - selected.endBeat) < tolerance,
      );
    if (!take || !old)
      throw Error('Pair aligned takes in Timeline before moving their linked regions.');
    const other = original.sections.filter((s) => duplicate || s.id !== old.id);
    if (
      other.some((s) => s.startBeat < targetEnd - tolerance && s.endBeat > targetStart + tolerance)
    )
      throw Error('Another region occupies that part of this lane. Choose an empty range.');
    const sourceEnd = toBeat(toTime(targetEnd) - shiftSeconds);
    if (sourceEnd > takeEnd(take) + tolerance)
      throw Error('This length runs past the end of the source take.');
    const keepTake = !duplicate && Math.abs(targetStart - old.startBeat) < tolerance;
    const sectionId = duplicate ? newId() : old.id;
    let takeId = take.id,
      takes = original.takes;
    if (!keepTake) {
      // Clone only the reference, keeping the full untrimmed tail available for a later extension.
      // Warp anchors from both tempo maps preserve playback timing when crossing a tempo change.
      const end = toBeat(toTime(takeEnd(take)) + shiftSeconds);
      const projected = (sourceBeat: number) => toBeat(toTime(sourceBeat) + shiftSeconds);
      const beats = [
        targetStart,
        end,
        ...targetMarks,
        ...timeline.tempo.flatMap((p) => [p.beat, projected(p.beat)]),
        ...take.warp.map((p) => projected(take.startBeat + p.beat)),
      ]
        .filter((b) => b >= targetStart && b <= end)
        .sort((a, b) => a - b)
        .filter((b, i, all) => i === 0 || b - all[i - 1] > tolerance);
      const warp = beats.map((b) => ({
        beat: b - targetStart,
        second: sourceAtBeat(take, toBeat(toTime(b) - shiftSeconds)),
      }));
      const reusable =
        !duplicate &&
        !group &&
        take.id.startsWith('placed-') &&
        !other.some((s) => s.takeId === take.id);
      takeId = reusable ? take.id : 'placed-' + newId();
      const placed = { ...take, id: takeId, startBeat: targetStart, warp };
      takes = reusable ? takes.map((t) => (t.id === take.id ? placed : t)) : [...takes, placed];
    }
    const section = { ...old, id: sectionId, takeId, startBeat: targetStart, endBeat: targetEnd };
    placements.set(original.id, { section, takeId });
    return { ...original, takes, sections: [...other, section] };
  });
  let end = timeline.lengthBeats;
  for (const t of nextTracks) for (const k of t.takes) end = Math.max(end, takeEnd(k));
  const rounded = Math.ceil(end / 4) * 4;
  const lengthBeats = toTime(rounded) <= TIMELINE_LIMITS.duration ? rounded : end;
  let next = parseTimeline({ ...timeline, tracks: nextTracks, lengthBeats });
  if (group && (duplicate || Math.abs(targetStart - selected.startBeat) >= tolerance))
    next = pairTakes(
      next,
      group,
      'Placed region',
      [...placements].map(([id, p]) => ({ trackId: id, takeId: p.takeId })),
    );
  return { timeline: next, id: placements.get(trackId)!.section.id };
}
