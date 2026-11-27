import {
  ackAudioTakeGroup,
  finishAudioTakeGroup,
  recoverAudioTakeGroups,
  type GroupDraftInfo,
} from './assets';
import type { TimelineState } from './model';

export function groupAlreadyPlaced(
  timeline: TimelineState,
  group: Pick<GroupDraftInfo, 'id' | 'lanes'>,
) {
  const ids = new Set(timeline.tracks.flatMap((t) => t.takes.map((take) => take.id)));
  for (let i = 0; i < group.lanes; i++)
    if (!ids.has('input-take-' + group.id + '-' + i)) return false;
  return true;
}
/** Call only after a named project containing this snapshot has been committed to storage. */
export async function acknowledgeSavedInputGroups(timeline: TimelineState) {
  const takes = new Map(
    timeline.tracks.flatMap((t) => t.takes.map((k) => [k.id, k.assetId] as const)),
  );
  if (![...takes.keys()].some((id) => id.startsWith('input-take-'))) return;
  const groups = await recoverAudioTakeGroups();
  for (const group of groups) {
    if (!groupAlreadyPlaced(timeline, group)) continue;
    const items = await finishAudioTakeGroup(group.id);
    if (
      items.length === group.lanes &&
      items.every((item, i) => takes.get('input-take-' + group.id + '-' + i) === item.asset.id)
    )
      await ackAudioTakeGroup(group.id);
  }
}
