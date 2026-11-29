import { newId } from '../model/types';
import { songOnAudioGrid } from '../studio/arrangeAudio';
import { studioBeatToSeconds } from '../studio/conductor';
import type { StudioState } from '../studio/model';
import type { SongTimeEdit } from '../studio/songTimeEdit';
import type { CompGroup } from './linkedComp';
import {
  parseTimeline,
  sourceAtBeat,
  takeEnd,
  tempoAtBeat,
  TIMELINE_LIMITS,
  type CompSection,
  type TempoPoint,
  type TimelineState,
  type TimelineTake,
} from './model';
import type { PunchRange } from './punch';

interface Slice {
  from: number;
  to: number;
  shift: number;
}

// Two clock conversions can move an exact boundary by a handful of floating-point units.
const coincident = (a: number, b: number) =>
  a === b ||
  (Number.isFinite(a) &&
    Number.isFinite(b) &&
    Math.abs(a - b) <= Number.EPSILON * 16 * Math.max(1, Math.abs(a), Math.abs(b)));

function intersection(first: number, last: number, slice: Slice) {
  const from = coincident(first, slice.from) ? first : Math.max(first, slice.from);
  const to = coincident(last, slice.to) ? last : Math.min(last, slice.to);
  return to > from && !coincident(from, to) ? { from, to } : undefined;
}

function sliceWarp(take: TimelineTake, from: number, to: number) {
  if (from === take.startBeat && to === takeEnd(take)) return take.warp;
  const offset = from - take.startBeat;
  return [
    { beat: 0, second: sourceAtBeat(take, from) },
    ...take.warp.flatMap((marker) => {
      const at = take.startBeat + marker.beat;
      return at > from && at < to && !coincident(at, from) && !coincident(at, to)
        ? [{ beat: marker.beat - offset, second: marker.second }]
        : [];
    }),
    { beat: to - from, second: sourceAtBeat(take, to) },
  ];
}

function rippleTempo(tempo: TempoPoint[], edit: SongTimeEdit, gap: number) {
  const { kind, start, end } = edit;
  const anchor = kind === 'duplicate' ? end : start;
  const result = tempo.filter((p) => p.beat < anchor && !coincident(p.beat, anchor));
  function chase(source: number, at: number) {
    const exact = tempo.find((p) => coincident(p.beat, source));
    const bpm = exact?.bpm ?? tempoAtBeat(source, tempo);
    if (exact || result.at(-1)?.bpm !== bpm) result.push({ beat: at, bpm });
  }
  if (kind === 'insert') {
    if (!result.length) result.push({ beat: 0, bpm: tempo[0].bpm });
    for (const point of tempo) {
      if (point.beat > start || coincident(point.beat, start)) {
        if (point.beat === 0) continue;
        result.push({ ...point, beat: point.beat + gap });
      }
    }
  } else {
    if (kind === 'duplicate') {
      chase(start, end);
      for (const point of tempo) {
        if (
          point.beat > start &&
          point.beat < end &&
          !coincident(point.beat, start) &&
          !coincident(point.beat, end)
        )
          result.push({ ...point, beat: point.beat + gap });
      }
    }
    chase(end, kind === 'delete' ? start : end + gap);
    for (const point of tempo) {
      if (point.beat > end && !coincident(point.beat, end))
        result.push({ ...point, beat: point.beat + (kind === 'delete' ? -gap : gap) });
    }
  }
  return result;
}

function ripplePunch(punch: PunchRange, edit: SongTimeEdit, gap: number): PunchRange | undefined {
  const { kind, start, end } = edit;
  if (kind === 'delete') {
    const move = (beat: number) => {
      if (beat <= start || coincident(beat, start)) return Math.min(beat, start);
      if (beat < end || coincident(beat, end)) return start;
      return beat - gap;
    };
    const startBeat = move(punch.startBeat),
      endBeat = move(punch.endBeat);
    return endBeat > startBeat ? { startBeat, endBeat } : undefined;
  }
  const anchor = kind === 'duplicate' ? end : start;
  return {
    startBeat:
      punch.startBeat >= anchor || coincident(punch.startBeat, anchor)
        ? punch.startBeat + gap
        : punch.startBeat,
    endBeat:
      punch.endBeat > anchor && !coincident(punch.endBeat, anchor)
        ? punch.endBeat + gap
        : punch.endBeat,
  };
}

// One explicit pass can become an original, inserted copy and surviving tail.
// Recorder-created multichannel passes instead use the shared capture token in each take ID.
type TakeLinks = Map<string, Map<string, Map<number, string>>>;
function rippleGroups(groups: CompGroup[], links: TakeLinks, slices: Slice[]) {
  return groups.map((group) => {
    const passes = group.passes.flatMap((pass) => {
      const assignment = pass.takes.map(({ trackId, takeId }) => ({
        trackId,
        pieces: links.get(trackId)!.get(takeId)!,
      }));
      // Individually positioned microphone takes can fall on different sides
      // of a cut without splitting. Keep their original manual pairing.
      if (assignment.every((member) => member.pieces.size <= 1)) {
        const takes = assignment.flatMap(({ trackId, pieces }) =>
          Array.from(pieces.values(), (takeId) => ({ trackId, takeId })),
        );
        return takes.length ? [{ ...pass, takes }] : [];
      }
      let first = true;
      return slices.flatMap((_, index) => {
        const takes = pass.takes.flatMap(({ trackId, takeId }) => {
          const id = links.get(trackId)?.get(takeId)?.get(index);
          return id ? [{ trackId, takeId: id }] : [];
        });
        if (!takes.length) return [];
        const id = first ? pass.id : newId();
        first = false;
        return [{ ...pass, id, takes }];
      });
    });
    if (passes.length > 64)
      throw Error('This time edit would exceed the 64 linked passes in ' + group.name + '.');
    return { ...group, passes };
  });
}

const captureToken = (id: string) => /^input-take-(.+)-(\d+)$/.exec(id);

function rippleTracks(timeline: TimelineState, slices: Slice[]) {
  const links: TakeLinks = new Map();
  const capturePrimary = new Map<string, number>();
  const captureClones = new Map<string, Map<number, string>>();
  const splitCaptures = new Set<string>();
  for (const track of timeline.tracks)
    for (const take of track.takes) {
      const capture = captureToken(take.id);
      if (!capture) continue;
      const surviving = slices.flatMap((s, i) =>
        intersection(take.startBeat, takeEnd(take), s) ? [i] : [],
      );
      if (surviving.length > 1) splitCaptures.add(capture[1]);
      const primary = surviving[0];
      if (primary !== undefined)
        capturePrimary.set(
          capture[1],
          Math.min(primary, capturePrimary.get(capture[1]) ?? Infinity),
        );
    }
  const tracks = timeline.tracks.map((track) => {
    const trackLinks = new Map<string, Map<number, string>>();
    links.set(track.id, trackLinks);
    const takes = track.takes.flatMap((take) => {
      const pieces = new Map<number, string>();
      trackLinks.set(take.id, pieces);
      const capture = captureToken(take.id);
      return slices.flatMap((slice, index) => {
        const range = intersection(take.startBeat, takeEnd(take), slice);
        if (!range) return [];
        let id = take.id;
        if (capture && splitCaptures.has(capture[1]) && index !== capturePrimary.get(capture[1])) {
          let family = captureClones.get(capture[1]);
          if (!family) captureClones.set(capture[1], (family = new Map()));
          if (!family.has(index)) family.set(index, newId());
          id = 'input-take-' + family.get(index) + '-' + capture[2];
        } else if (!capture && pieces.size) id = newId();
        pieces.set(index, id);
        return [
          {
            ...take,
            id,
            startBeat: range.from + slice.shift,
            warp: sliceWarp(take, range.from, range.to),
          },
        ];
      });
    });
    if (takes.length > TIMELINE_LIMITS.takesPerTrack)
      throw Error(
        'This time edit needs ' +
          takes.length +
          ' take lanes on ' +
          track.name +
          '. Each audio track supports ' +
          TIMELINE_LIMITS.takesPerTrack +
          '.',
      );
    const sections = track.sections.flatMap((section) => {
      const result: CompSection[] = [];
      slices.forEach((slice, index) => {
        const range = intersection(section.startBeat, section.endBeat, slice);
        const takeId = trackLinks.get(section.takeId)?.get(index);
        if (takeId && range)
          result.push({
            ...section,
            id: result.length ? newId() : section.id,
            takeId,
            startBeat: range.from + slice.shift,
            endBeat: range.to + slice.shift,
          });
      });
      return result;
    });
    return { ...track, takes, sections };
  });
  return { tracks, links };
}

/** Coordinates use original audio Timeline beats. Insert can carry the actual duration
 * of the gap on a different conductor, expressed in seconds. Original WAVs stay intact. */
export function editAudioTime(
  timeline: TimelineState,
  edit: SongTimeEdit,
  insertedSeconds?: number,
): TimelineState {
  const { kind, start, end } = edit;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start ||
    !['insert', 'delete', 'duplicate'].includes(kind)
  )
    throw Error('Select a positive song-time range starting at or after beat zero.');
  if (start > timeline.lengthBeats || (start === timeline.lengthBeats && kind !== 'insert'))
    return timeline;
  let gap = end - start;
  if (kind === 'insert' && insertedSeconds !== undefined) {
    let bpm = timeline.tempo[0].bpm;
    for (const point of timeline.tempo) {
      if (point.beat >= start || coincident(point.beat, start)) break;
      bpm = point.bpm;
    }
    gap = (insertedSeconds * bpm) / 60;
  }
  if (!(gap > 0) || !Number.isFinite(gap)) throw Error('The song-time duration must be positive.');
  let lengthBeats: number, slices: Slice[];
  if (kind === 'delete') {
    lengthBeats = Math.max(1, Math.min(start, timeline.lengthBeats), timeline.lengthBeats - gap);
    slices = [
      { from: 0, to: start, shift: 0 },
      { from: end, to: Infinity, shift: -gap },
    ];
  } else if (kind === 'duplicate') {
    lengthBeats = Math.max(timeline.lengthBeats, end) + gap;
    slices = [
      { from: 0, to: end, shift: 0 },
      { from: start, to: end, shift: gap },
      { from: end, to: Infinity, shift: gap },
    ];
  } else {
    lengthBeats = timeline.lengthBeats + gap;
    slices = [
      { from: 0, to: start, shift: 0 },
      { from: start, to: Infinity, shift: gap },
    ];
  }
  if (lengthBeats > TIMELINE_LIMITS.lengthBeats)
    throw Error('The edited audio Timeline would exceed its maximum length of 65,536 beats.');
  const { tracks, links } = rippleTracks(timeline, slices);
  return parseTimeline({
    ...timeline,
    lengthBeats,
    tracks,
    tempo: rippleTempo(timeline.tempo, edit, gap),
    punch: timeline.punch && ripplePunch(timeline.punch, edit, gap),
    compGroups: timeline.compGroups && rippleGroups(timeline.compGroups, links, slices),
  });
}

/** A mixed arrangement's shared ruler is in Studio beats, while recorded audio owns
 * its own tempo map. Cut and copy matching wall-clock intervals in each domain. */
export function editTimelineSongTime(
  timeline: TimelineState,
  beforeStudio: StudioState,
  afterStudio: StudioState,
  edit: SongTimeEdit,
  bpm: number,
): TimelineState {
  const start = songOnAudioGrid(beforeStudio, timeline, bpm, edit.start);
  const end = songOnAudioGrid(beforeStudio, timeline, bpm, edit.end);
  const insertedSeconds =
    studioBeatToSeconds(afterStudio, edit.end, bpm) -
    studioBeatToSeconds(afterStudio, edit.start, bpm);
  return editAudioTime(timeline, { kind: edit.kind, start, end }, insertedSeconds);
}
