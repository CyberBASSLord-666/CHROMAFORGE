import { sameAudio } from './assets';
import { newId } from '../model/types';
import { songOnAudioGrid } from '../studio/arrangeAudio';
import { studioBeatToSeconds } from '../studio/conductor';
import type { StudioState } from '../studio/model';
import { hasTempoRamp, spliceTempoMap } from '../studio/tempoClock';
import type { SongTimeEdit } from '../studio/songTimeEdit';
import type { CompGroup } from './linkedComp';
import {
  parseTimeline,
  sliceTakeWarp,
  takeEnd,
  tempoAtBeat,
  TIMELINE_LIMITS,
  type CompSection,
  type TempoPoint,
  type TimelineAsset,
  type TimelineState,
  type TimelineTrack,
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

/** Shared ruler to audio clock round-trips can land just outside an exact take
 * boundary. Anchor the translated position to the cut, keeping source warp intact. */
function shifted(beat: number, slice: Slice) {
  if (coincident(beat, slice.from)) return slice.from + slice.shift;
  if (coincident(beat, slice.to)) return slice.to + slice.shift;
  return beat + slice.shift;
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

function rippleTracks(
  timeline: Pick<TimelineState, 'tracks'>,
  slices: Slice[],
  newIdentities = false,
) {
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
        if (
          capture &&
          (newIdentities ||
            (splitCaptures.has(capture[1]) && index !== capturePrimary.get(capture[1])))
        ) {
          let family = captureClones.get(capture[1]);
          if (!family) captureClones.set(capture[1], (family = new Map()));
          if (!family.has(index)) family.set(index, newId());
          id = 'input-take-' + family.get(index) + '-' + capture[2];
        } else if (!capture && (newIdentities || pieces.size)) id = newId();
        pieces.set(index, id);
        return [
          {
            ...take,
            id,
            startBeat: shifted(range.from, slice),
            warp: sliceTakeWarp(take, range.from, range.to),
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
            id: newIdentities || result.length ? newId() : section.id,
            takeId,
            startBeat: shifted(range.from, slice),
            endBeat: shifted(range.to, slice),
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
    // At a step the inserted silence uses the incoming rate; inside a ramp use
    // the interpolated rate where it was interrupted.
    const marker = timeline.tempo.findIndex((p) => coincident(p.beat, start));
    const previous = marker > 0 ? timeline.tempo[marker - 1] : undefined;
    const bpm = previous?.rampTo ?? previous?.bpm ?? tempoAtBeat(start, timeline.tempo);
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
    tempo: hasTempoRamp(timeline.tempo)
      ? spliceTempoMap(
          slices.map((s) => ({
            points: timeline.tempo,
            from: s.from,
            to: s.to,
            at: s.from + s.shift,
          })),
        )
      : rippleTempo(timeline.tempo, edit, gap),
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

/** Metadata for a single project's audio lanes; original recordings remain content-addressed.
 * Clipboard beats start at zero on the source audio clock, independent of the Studio ruler. */
export interface TimelineTimeClipboard {
  lengthBeats: number;
  tempo: TempoPoint[];
  tracks: TimelineTrack[];
  assets: TimelineAsset[];
  groups: CompGroup[];
}

export function copyTimelineSongTime(
  timeline: TimelineState,
  studio: StudioState,
  start: number,
  end: number,
  bpm: number,
): TimelineTimeClipboard {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start)
    throw Error('Select a positive song-time range to copy.');
  const from = songOnAudioGrid(studio, timeline, bpm, start);
  const to = songOnAudioGrid(studio, timeline, bpm, end);
  const slices = [{ from, to, shift: -from }];
  const { tracks, links } = rippleTracks(timeline, slices);
  const selected = tracks.filter((track) => track.takes.length);
  const selectedIds = new Set(selected.map((t) => t.id));
  const sourceAssets = new Set(selected.flatMap((t) => t.takes.map((k) => k.assetId)));
  const groups = rippleGroups(timeline.compGroups ?? [], links, slices).filter((g) =>
    g.trackIds.some((id) => selectedIds.has(id)),
  );
  return structuredClone({
    lengthBeats: to - from,
    tempo: spliceTempoMap([{ points: timeline.tempo, from, to, at: 0 }]),
    tracks: tracks.filter((track) => selectedIds.has(track.id) || groups.some((g) => g.trackIds.includes(track.id))),
    assets: timeline.assets.filter((asset) => sourceAssets.has(asset.id)),
    groups,
  });
}

export function pasteTimelineSongTime(
  timeline: TimelineState,
  beforeStudio: StudioState,
  clipboard: TimelineTimeClipboard,
  atBeat: number,
  bpm: number,
  portable = false,
): TimelineState {
  if (!Number.isFinite(atBeat) || atBeat < 0)
    throw Error('Choose a paste position at or after beat zero.');
  const at = songOnAudioGrid(beforeStudio, timeline, bpm, atBeat);
  const gap = clipboard.lengthBeats;
  const lengthBeats = Math.max(at, timeline.lengthBeats) + gap;
  if (lengthBeats > TIMELINE_LIMITS.lengthBeats)
    throw Error('The pasted audio Timeline would exceed its maximum length of 65,536 beats.');
  if (portable) {
    for (const asset of clipboard.assets) {
      const existing = timeline.assets.find((a) => a.id === asset.id);
      if (existing && !sameAudio(existing, asset))
        throw Error('Conflicting audio metadata for ' + asset.name + '. Restore the destination recording before pasting.');
    }
    const missing = clipboard.tracks.filter((track) => !timeline.tracks.some((t) => t.id === track.id));
    const groups = clipboard.groups.filter((group) => !timeline.compGroups?.some((g) => g.id === group.id));
    timeline = {
      ...timeline, tracks: [...timeline.tracks, ...missing.map((track) => ({ ...track, sections: [], takes: [] }))],
      compGroups: [...(timeline.compGroups ?? []), ...groups.map((group) => ({ ...group, passes: [] }))],
    };
  }
  for (const track of clipboard.tracks)
    if (!timeline.tracks.some((t) => t.id === track.id))
      throw Error(
        'The copied audio track “' + track.name + '” was removed. Restore it or copy a new range.',
      );
  for (const group of clipboard.groups) {
    const current = timeline.compGroups?.find((g) => g.id === group.id);
    if (!current || !group.trackIds.every((id) => current.trackIds.includes(id)))
      throw Error(
        'The copied audio group “' +
          group.name +
          '” changed. Restore its linked tracks or copy a new range.',
      );
  }

  const keep = [
    { from: 0, to: at, shift: 0 },
    { from: at, to: Infinity, shift: gap },
  ];
  const kept = rippleTracks(timeline, keep);
  const clipSlices = [{ from: 0, to: gap, shift: at }];
  const pasted = rippleTracks(clipboard, clipSlices, true);
  const tracks = kept.tracks.map((track) => {
    const material = pasted.tracks.find((t) => t.id === track.id);
    if (!material) return track;
    if (track.takes.length + material.takes.length > TIMELINE_LIMITS.takesPerTrack)
      throw Error(
        'Pasting would exceed the ' +
          TIMELINE_LIMITS.takesPerTrack +
          ' take lanes on ' +
          track.name +
          '.',
      );
    return {
      ...track,
      takes: [...track.takes, ...material.takes],
      sections: [...track.sections, ...material.sections],
    };
  });
  const pastedGroups = rippleGroups(clipboard.groups, pasted.links, clipSlices);
  const compGroups = rippleGroups(timeline.compGroups ?? [], kept.links, keep).map((g) => {
    const copied = pastedGroups.find((group) => group.id === g.id);
    if (!copied?.passes.length) return g;
    const passes = [...g.passes, ...copied.passes.map((pass) => ({ ...pass, id: newId() }))];
    if (passes.length > 64)
      throw Error('Pasting would exceed the 64 linked passes in ' + g.name + '.');
    return { ...g, passes };
  });
  const assets = [
    ...timeline.assets,
    ...clipboard.assets.filter((a) => !timeline.assets.some((b) => b.id === a.id)),
  ];
  return parseTimeline({
    ...timeline,
    lengthBeats,
    assets,
    tracks,
    compGroups,
    tempo: spliceTempoMap([
      { points: timeline.tempo, from: 0, to: at, at: 0 },
      { points: clipboard.tempo, from: 0, to: gap, at },
      { points: timeline.tempo, from: at, to: Infinity, at: at + gap },
    ]),
    punch:
      timeline.punch &&
      ripplePunch(timeline.punch, { kind: 'insert', start: at, end: at + gap }, gap),
  });
}
