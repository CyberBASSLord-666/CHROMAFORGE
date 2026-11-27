import { useCallback, useRef, useState } from 'react';
import { withEditedStudioEnd } from './conductor';
import { type StudioState } from './model';

type TempoChange = { before: number; after: number };
type Point = { value: StudioState; tempo?: TempoChange };
type History = { value: StudioState; past: Point[]; future: Point[]; lastMix: number };
function mixOnly(a: StudioState, b: StudioState) {
  if (
    a.conductor !== b.conductor ||
    a.scenes !== b.scenes ||
    a.arrangement !== b.arrangement ||
    a.assets !== b.assets ||
    a.tracks.length !== b.tracks.length
  )
    return false;
  let changed = 0;
  for (let n = 0; n < a.tracks.length; n++) {
    const x = a.tracks[n],
      y = b.tracks[n];
    if (x === y) continue;
    if (
      x.id !== y.id ||
      x.clips !== y.clips ||
      x.name !== y.name ||
      x.patch !== y.patch ||
      x.mute !== y.mute ||
      x.solo !== y.solo
    )
      return false;
    changed++;
  }
  return changed === 1;
}
export function useStudioHistory(initial: () => StudioState) {
  const [history, set] = useState<History>(() => ({
    value: initial(),
    past: [],
    future: [],
    lastMix: 0,
  }));
  const current = useRef(history);
  const publish = useCallback((h: History) => {
    current.current = h;
    set(h);
  }, []);
  const commit = useCallback(
    (value: StudioState, tempo?: TempoChange) => {
      const prev = current.current;
      if (value === prev.value) return;
      if (!tempo) value = withEditedStudioEnd(prev.value, value);
      const now = performance.now();
      const mixer = !tempo && mixOnly(prev.value, value);
      const grouped = mixer && prev.lastMix > 0 && now - prev.lastMix < 600;
      publish({
        value,
        past: grouped ? prev.past : [...prev.past.slice(-23), { value: prev.value, tempo }],
        future: [],
        lastMix: mixer ? now : 0,
      });
    },
    [publish],
  );
  const restore = useCallback(
    (value: StudioState) => publish({ value, past: [], future: [], lastMix: 0 }),
    [publish],
  );
  function move(back: boolean, bpm: number) {
    const h = current.current;
    const point = back ? h.past.at(-1) : h.future[0];
    if (!point) return;
    // A later manual tempo edit belongs to the performance, outside the Studio undo stack.
    const expected = back ? point.tempo?.after : point.tempo?.before;
    const tempo = bpm === expected ? point.tempo : undefined;
    const opposite = { value: h.value, tempo };
    publish({
      value: point.value,
      past: back ? h.past.slice(0, -1) : [...h.past, opposite],
      future: back ? [opposite, ...h.future] : h.future.slice(1),
      lastMix: 0,
    });
    return back ? tempo?.before : tempo?.after;
  }
  return {
    studio: history.value,
    setStudio: commit,
    restoreStudio: restore,
    undoStudio: history.past.length ? (bpm: number) => move(true, bpm) : undefined,
    redoStudio: history.future.length ? (bpm: number) => move(false, bpm) : undefined,
  };
}
