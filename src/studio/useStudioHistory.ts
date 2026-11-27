import { useCallback, useState } from 'react';
import { type StudioState } from './model';

type History = { value: StudioState; past: StudioState[]; future: StudioState[]; lastMix: number };
function mixOnly(a: StudioState, b: StudioState) {
  if (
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
  const commit = useCallback((value: StudioState) => {
    const now = performance.now();
    set((prev) => {
      if (value === prev.value) return prev;
      const mixer = mixOnly(prev.value, value);
      const grouped = mixer && prev.lastMix > 0 && now - prev.lastMix < 600;
      return {
        value,
        past: grouped ? prev.past : [...prev.past.slice(-23), prev.value],
        future: [],
        lastMix: mixer ? now : 0,
      };
    });
  }, []);
  const restore = useCallback(
    (value: StudioState) => set({ value, past: [], future: [], lastMix: 0 }),
    [],
  );
  const undo = () =>
    set((h) =>
      !h.past.length
        ? h
        : {
            value: h.past[h.past.length - 1],
            past: h.past.slice(0, -1),
            future: [h.value, ...h.future],
            lastMix: 0,
          },
    );
  const redo = () =>
    set((h) =>
      !h.future.length
        ? h
        : { value: h.future[0], past: [...h.past, h.value], future: h.future.slice(1), lastMix: 0 },
    );
  return {
    studio: history.value,
    setStudio: commit,
    restoreStudio: restore,
    undoStudio: history.past.length ? undo : undefined,
    redoStudio: history.future.length ? redo : undefined,
  };
}
