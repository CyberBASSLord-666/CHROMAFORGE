import { useCallback, useRef, useState } from 'react';
import { emptyTimeline, type TimelineState } from './model';

type History = { timeline: TimelineState; past: TimelineState[]; future: TimelineState[] };
function weight(s: TimelineState) {
  let count = s.assets.length + s.tempo.length;
  for (const t of s.tracks) {
    count += t.sections.length + t.takes.length;
    for (const k of t.takes) count += k.warp.length;
  }
  return count;
}
function append(list: TimelineState[], entry: TimelineState) {
  const next = [...list.slice(-31), entry];
  let count = 0;
  for (let i = next.length - 1; i >= 0; i--) {
    count += weight(next[i]);
    if (i < next.length - 1 && count > 300000) return next.slice(i + 1);
  }
  return next;
}
/** Audio stays in IndexedDB: undo only retains bounded session metadata. */
export function useTimelineHistory(initial: TimelineState | (() => TimelineState) = emptyTimeline) {
  const [snapshot, setSnapshot] = useState<History>(() => ({
    timeline: typeof initial === 'function' ? initial() : initial,
    past: [],
    future: [],
  }));
  const latest = useRef(snapshot);
  const publish = useCallback((h: History) => {
    latest.current = h;
    setSnapshot(h);
  }, []);
  const setTimeline = useCallback(
    (edit: TimelineState | ((current: TimelineState) => TimelineState)) => {
      const prev = latest.current,
        timeline = typeof edit === 'function' ? edit(prev.timeline) : edit;
      if (prev.timeline !== timeline)
        publish({ timeline, past: append(prev.past, prev.timeline), future: [] });
    },
    [publish],
  );
  const resetTimeline = useCallback(
    (timeline: TimelineState) => publish({ timeline, past: [], future: [] }),
    [publish],
  );
  const undo = useCallback(() => {
    const h = latest.current;
    if (h.past.length)
      publish({
        timeline: h.past.at(-1)!,
        past: h.past.slice(0, -1),
        future: append(h.future, h.timeline),
      });
  }, [publish]);
  const redo = useCallback(() => {
    const h = latest.current;
    if (h.future.length)
      publish({
        timeline: h.future.at(-1)!,
        future: h.future.slice(0, -1),
        past: append(h.past, h.timeline),
      });
  }, [publish]);
  return {
    timeline: snapshot.timeline,
    setTimeline,
    resetTimeline,
    undo,
    redo,
    canUndo: !!snapshot.past.length,
    canRedo: !!snapshot.future.length,
  };
}
