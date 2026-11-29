export type TrackPosition = 'first' | 'last' | 'before' | 'after';

/** Move an ordered selection as a block. References to tracks in clips, outputs and groups remain valid. */
export function reorderTracks<T extends { id: string }>(
  tracks: T[],
  selection: ReadonlySet<string>,
  position: TrackPosition,
  targetId = '',
): T[] {
  const moving = tracks.filter((track) => selection.has(track.id));
  const staying = tracks.filter((track) => !selection.has(track.id));
  if (!moving.length || !staying.length) return tracks;
  let at = position === 'first' ? 0 : staying.length;
  if (position === 'before' || position === 'after') {
    at = staying.findIndex((track) => track.id === targetId);
    if (at < 0) return tracks;
    if (position === 'after') at++;
  }
  const next = [...staying.slice(0, at), ...moving, ...staying.slice(at)];
  return tracks.every((track, index) => track === next[index]) ? tracks : next;
}
