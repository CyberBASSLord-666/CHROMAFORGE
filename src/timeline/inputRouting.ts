import {
  addTimelineTake,
  newTimelineTrack,
  TIMELINE_LIMITS,
  type TimelineAsset,
  type TimelineState,
} from './model';

export const MAX_INPUT_CHANNELS = 8;
export type InputLayout = 'single' | 'mono' | 'pairs';
export interface InputLane {
  channels: number[];
  label: string;
  target: string | null;
  armed: boolean;
}
export function inputLanes(count: number, layout: InputLayout): InputLane[] {
  const lanes: InputLane[] = [];
  const limit = Math.max(1, Math.min(MAX_INPUT_CHANNELS, Math.floor(count)));
  for (let ch = 0; ch < limit; ) {
    const pair = layout !== 'mono' && ch + 1 < limit;
    lanes.push({
      channels: pair ? [ch, ch + 1] : [ch],
      label: pair ? 'Inputs ' + (ch + 1) + '–' + (ch + 2) : 'Input ' + (ch + 1),
      target: null,
      armed: true,
    });
    ch += pair ? 2 : 1;
    if (layout === 'single') break;
  }
  return lanes;
}
export function routingProblem(
  lanes: readonly Pick<InputLane, 'target'>[],
  tracks: TimelineState['tracks'],
) {
  if (!lanes.length) return 'Arm at least one input to record.';
  const existing = new Set<string>();
  let fresh = 0;
  for (const lane of lanes) {
    if (!lane.target) {
      fresh++;
      continue;
    }
    if (existing.has(lane.target)) return 'Choose a different Timeline track for each armed input.';
    const track = tracks.find((t) => t.id === lane.target);
    if (!track) return 'A destination track is unavailable. Choose a new track.';
    if (track.takes.length >= TIMELINE_LIMITS.takesPerTrack)
      return track.name + ' is at its take limit.';
    existing.add(lane.target);
  }
  return tracks.length + fresh > TIMELINE_LIMITS.tracks
    ? 'There are too few free Timeline tracks. Choose existing destinations or arm fewer inputs.'
    : '';
}

export type TakePlacement = { asset: TimelineAsset; target: string | null; label: string };
/** Build every lane in memory first; one parent state commit gives one Undo. Stable take
 * IDs make retry after a failed recovery-receipt acknowledgement idempotent. */
export function placeInputGroup(
  timeline: TimelineState,
  items: readonly TakePlacement[],
  beat: number,
  groupId: string,
): TimelineState {
  if (!groupId || groupId.length > 96 || items.length > MAX_INPUT_CHANNELS || !items.length)
    throw Error('Invalid simultaneous take group.');
  const first = items[0].asset;
  if (items.some((i) => i.asset.sampleRate !== first.sampleRate || i.asset.frames !== first.frames))
    throw Error('The input tracks must start and end on the same sample.');
  const ids = items.map((_, i) => 'input-take-' + groupId + '-' + i);
  const previous = new Map(
    timeline.tracks.flatMap((t) => t.takes.map((take) => [take.id, take] as const)),
  );
  const present = ids.filter((id) => previous.has(id));
  if (present.length) {
    if (
      present.length === ids.length &&
      ids.every((id, i) => previous.get(id)?.assetId === items[i].asset.id)
    )
      return timeline;
    throw Error(
      'Some of these takes already exist on the Timeline. Keep the current edits or recover the complete group in a fresh project.',
    );
  }
  const problem = routingProblem(items, timeline.tracks);
  if (problem) throw Error(problem);
  let next = timeline;
  items.forEach((item, index) => {
    let target = item.target;
    if (!target) {
      const track = newTimelineTrack(item.label);
      next = { ...next, tracks: [...next.tracks, track] };
      target = track.id;
    }
    next = addTimelineTake(next, target, item.asset, beat, ids[index]);
  });
  return next;
}
