import { useCallback, useRef, useState } from 'react';
import { defaultRouting } from './routing';
import { withEditedStudioEnd } from './conductor';
import { type StudioState } from './model';

type TempoChange = { before: number; after: number };
type Point = { value: StudioState; tempo?: TempoChange };
type History = {
  value: StudioState;
  past: Point[];
  future: Point[];
  lastMix: number;
  mixKey?: string;
};
/** Coalesce one moving fader. Fast changes to two different controls remain independently undoable. */
function sliderKey(a: StudioState, b: StudioState) {
  if (
    a.automation !== b.automation ||
    a.conductor !== b.conductor ||
    a.scenes !== b.scenes ||
    a.arrangement !== b.arrangement ||
    a.assets !== b.assets ||
    a.tracks.length !== b.tracks.length
  )
    return;
  if (a.tracks === b.tracks) {
    if (a.routing === b.routing) return a.masterGain !== b.masterGain ? 'master' : undefined;
    const x = a.routing ?? defaultRouting,
      y = b.routing ?? defaultRouting;
    for (const key of ['crossfader', 'echoGain', 'roomGain', 'feedback'] as const)
      if (x[key] !== y[key]) return key;
    if (x.groups.length !== y.groups.length) return;
    const changed = y.groups.filter((group, i) => group !== x.groups[i]);
    if (changed.length !== 1) return;
    const group = changed[0],
      prev = x.groups.find((g) => g.id === group.id);
    return prev && prev.name === group.name && prev.mute === group.mute && prev.gain !== group.gain
      ? 'group/' + group.id
      : undefined;
  }
  if (a.routing !== b.routing || a.masterGain !== b.masterGain) return;
  const i = b.tracks.findIndex((t, index) => t !== a.tracks[index]);
  if (i < 0 || b.tracks.some((t, index) => t !== a.tracks[index] && index !== i)) return;
  const x = a.tracks[i],
    y = b.tracks[i];
  if (
    x.id !== y.id ||
    x.clips !== y.clips ||
    x.regions !== y.regions ||
    x.name !== y.name ||
    x.patch !== y.patch ||
    x.mute !== y.mute ||
    x.solo !== y.solo
  )
    return;
  for (const key of ['gain', 'pan'] as const) if (x[key] !== y[key]) return x.id + '/' + key;
  for (const key of ['echo', 'room'] as const)
    if ((x.route?.[key] ?? 0) !== (y.route?.[key] ?? 0)) return x.id + '/' + key;
  if (x.devices !== y.devices) {
    const fields = Object.keys(y.devices ?? {}) as (keyof NonNullable<typeof y.devices>)[];
    const keys = fields.filter((key) => x.devices?.[key] !== y.devices?.[key]);
    if (keys.length === 1 && typeof y.devices?.[keys[0]] === 'number')
      return x.id + '/device/' + keys[0];
  }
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
      const mixKey = tempo ? undefined : sliderKey(prev.value, value);
      const grouped =
        mixKey && mixKey === prev.mixKey && prev.lastMix > 0 && now - prev.lastMix < 600;
      publish({
        value,
        past: grouped ? prev.past : [...prev.past.slice(-23), { value: prev.value, tempo }],
        future: [],
        lastMix: mixKey ? now : 0,
        mixKey,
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
