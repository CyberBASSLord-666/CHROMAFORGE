import {
  TIMELINE_LIMITS,
  compRange,
  parseTimeline,
  splitSection,
  takeEnd,
  type CompSection,
  type TimelineState,
  type TimelineTake,
  type TimelineTrack,
} from './model';
import { newId } from '../model/types';

export interface CompPass {
  id: string;
  name: string;
  takes: { trackId: string; takeId: string }[];
}
export interface CompGroup {
  id: string;
  name: string;
  trackIds: string[];
  passes: CompPass[];
}

function list(v: unknown, max: number) {
  if (!Array.isArray(v) || v.length > max) throw Error('Invalid linked comp list.');
  return v as unknown[];
}
function record(v: unknown) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('Invalid linked comp metadata.');
  return v as Record<string, unknown>;
}
function label(v: unknown) {
  if (typeof v !== 'string' || !v.trim() || v.length > 160)
    throw Error('Choose a linked comp name or ID from 1 to 160 characters.');
  return v;
}
function addOnce(set: Set<string>, id: string, message: string) {
  if (set.has(id)) throw Error(message);
  set.add(id);
}
export function parseCompGroups(value: unknown, tracks: TimelineTrack[]): CompGroup[] {
  const owners = new Set<string>(),
    ids = new Set<string>(),
    byId = new Map(tracks.map((t) => [t.id, t]));
  return list(value, Math.floor(TIMELINE_LIMITS.tracks / 2)).map((raw) => {
    const g = record(raw),
      id = label(g.id),
      name = label(g.name);
    addOnce(ids, id, 'Duplicate comp group ID.');
    const trackIds = list(g.trackIds, TIMELINE_LIMITS.tracks).map(label);
    if (trackIds.length < 2) throw Error('Select at least two Timeline tracks to link.');
    for (const member of trackIds) {
      if (!byId.has(member)) throw Error('A linked track is missing.');
      addOnce(owners, member, 'A track can belong to only one comp group.');
    }
    const passIds = new Set<string>(),
      assigned = new Map(trackIds.map((t) => [t, new Set<string>()]));
    const passes = list(g.passes, 64).map((raw) => {
      const p = record(raw),
        pid = label(p.id),
        pname = label(p.name),
        seen = new Set<string>();
      addOnce(passIds, pid, 'Duplicate linked performance ID.');
      const takes = list(p.takes, trackIds.length).map((raw) => {
        const k = record(raw),
          trackId = label(k.trackId),
          takeId = label(k.takeId);
        const member = assigned.get(trackId);
        if (!member || !byId.get(trackId)?.takes.some((t) => t.id === takeId))
          throw Error('A linked performance references a missing take.');
        addOnce(seen, trackId, 'Choose one take per linked track.');
        addOnce(member, takeId, 'This take is already paired with another performance.');
        return { trackId, takeId };
      });
      if (!takes.length) throw Error('A linked performance needs at least one source take.');
      return { id: pid, name: pname, takes };
    });
    return { id, name, trackIds, passes };
  });
}
export const groupForTrack = (s: TimelineState, trackId?: string) =>
  s.compGroups?.find((g) => trackId && g.trackIds.includes(trackId));
export function linkTracks(s: TimelineState, trackIds: string[], name: string) {
  return parseTimeline({
    ...s,
    compGroups: [...(s.compGroups ?? []), { id: newId(), name: name.trim(), trackIds, passes: [] }],
  });
}
export function unlinkTracks(s: TimelineState, group: CompGroup) {
  return parseTimeline({ ...s, compGroups: s.compGroups?.filter((g) => g.id !== group.id) });
}
export function pairTakes(
  s: TimelineState,
  group: CompGroup,
  name: string,
  takes: CompPass['takes'],
) {
  if (takes.length !== group.trackIds.length) throw Error('Choose a take for every linked track.');
  return parseTimeline({
    ...s,
    compGroups: s.compGroups?.map((g) =>
      g.id === group.id
        ? { ...g, passes: [...g.passes, { id: newId(), name: name.trim(), takes }] }
        : g,
    ),
  });
}
export function forgetPass(s: TimelineState, group: CompGroup, passId: string) {
  return parseTimeline({
    ...s,
    compGroups: s.compGroups?.map((g) =>
      g.id === group.id ? { ...g, passes: g.passes.filter((p) => p.id !== passId) } : g,
    ),
  });
}
export function pruneGroups(groups: CompGroup[] | undefined, tracks: TimelineTrack[]) {
  const byId = new Map(tracks.map((t) => [t.id, new Set(t.takes.map((k) => k.id))]));
  return groups?.flatMap((g) => {
    const trackIds = g.trackIds.filter((id) => byId.has(id));
    if (trackIds.length < 2) return [];
    const passes = g.passes.flatMap((p) => {
      const takes = p.takes.filter((k) => byId.get(k.trackId)?.has(k.takeId));
      return takes.length ? [{ ...p, takes }] : [];
    });
    return [{ ...g, trackIds, passes }];
  });
}
const captureId = (takeId: string) => /^input-take-(.+)-\d+$/.exec(takeId)?.[1];
export interface PairedTake {
  track: TimelineTrack;
  take?: TimelineTake;
}
export function resolvePass(s: TimelineState, g: CompGroup, trackId: string, takeId: string) {
  const explicit = g.passes.find((p) =>
    p.takes.some((k) => k.trackId === trackId && k.takeId === takeId),
  );
  const recording = captureId(takeId);
  const members: PairedTake[] = g.trackIds.map((id) => {
    const track = s.tracks.find((t) => t.id === id)!;
    const assigned = explicit?.takes.find((k) => k.trackId === id);
    let take;
    if (id === trackId) take = track.takes.find((k) => k.id === takeId);
    else if (explicit) take = track.takes.find((k) => k.id === assigned?.takeId);
    else if (recording) {
      const reserved = new Set(
        g.passes.flatMap((p) => p.takes.filter((k) => k.trackId === id).map((k) => k.takeId)),
      );
      const matches = track.takes.filter(
        (k) => captureId(k.id) === recording && !reserved.has(k.id),
      );
      if (matches.length === 1) take = matches[0];
    }
    return { track, take };
  });
  return { name: explicit?.name ?? (recording ? 'Recorded pass' : 'Unpaired take'), members };
}
const tolerance = 1e-8;
function sameSection(track: TimelineTrack, ref: CompSection) {
  const section = track.sections.find(
    (c) =>
      Math.abs(c.startBeat - ref.startBeat) <= tolerance &&
      Math.abs(c.endBeat - ref.endBeat) <= tolerance,
  );
  if (!section)
    throw Error(
      track.name + ' has different section boundaries. Use the take in a shared range first.',
    );
  return section;
}
function editMembers(s: TimelineState, members: Map<string, TimelineTrack>) {
  return parseTimeline({ ...s, tracks: s.tracks.map((t) => members.get(t.id) ?? t) });
}
export function compLinkedRange(
  s: TimelineState,
  group: CompGroup,
  trackId: string,
  takeId: string,
  start: number,
  end: number,
  replace?: CompSection,
) {
  const updated = new Map<string, TimelineTrack>();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
    throw Error('Enter a positive beat range.');
  for (const { track, take } of resolvePass(s, group, trackId, takeId).members) {
    if (!take)
      throw Error(
        'Missing partner on ' + track.name + '. Pair a take for every track in Linked comping.',
      );
    if (start < take.startBeat - tolerance || end > takeEnd(take) + tolerance)
      throw Error(
        track.name +
          ' does not cover the full selected range. Shorten the range or pair a longer take.',
      );
    const prior = replace ? sameSection(track, replace) : undefined;
    const before = prior
      ? { ...track, sections: track.sections.filter((c) => c.id !== prior.id) }
      : track;
    updated.set(track.id, compRange(before, take.id, start, end, prior?.id, prior?.takeId === take.id ? prior.volumeEnvelope : undefined));
  }
  return editMembers(s, updated);
}
export function splitLinked(s: TimelineState, g: CompGroup, beat: number) {
  const updated = new Map<string, TimelineTrack>();
  for (const id of g.trackIds) {
    const track = s.tracks.find((t) => t.id === id)!;
    if (
      track.sections.some(
        (c) => Math.abs(c.startBeat - beat) <= tolerance || Math.abs(c.endBeat - beat) <= tolerance,
      )
    )
      continue;
    const chosen = track.sections.find((c) => c.startBeat < beat && beat < c.endBeat);
    if (!chosen)
      throw Error(
        'No comp section at the cursor on ' +
          track.name +
          '. Choose a beat covered on every track.',
      );
    updated.set(id, splitSection(track, chosen.id, beat));
  }
  return updated.size ? editMembers(s, updated) : s;
}
export function removeLinkedSection(s: TimelineState, g: CompGroup, ref: CompSection) {
  const updated = new Map<string, TimelineTrack>();
  for (const id of g.trackIds) {
    const track = s.tracks.find((t) => t.id === id)!;
    const remove = sameSection(track, ref);
    updated.set(id, { ...track, sections: track.sections.filter((c) => c.id !== remove.id) });
  }
  return editMembers(s, updated);
}
