import type { TimelineState } from '../timeline/model';
import type { StudioState } from './model';
import { withEditedStudioEnd } from './conductor';
import { defaultRouting } from './routing';

export type EditScope = 'studio' | 'timeline' | 'song';
export type HistoryDirection = 'undo' | 'redo';
type TempoChange = { before: number; after: number };
type Song = { studio: StudioState; timeline: TimelineState };
type Point = Partial<Song> & { tempo?: TempoChange };
type Snapshot = Song & { past: Point[]; future: Point[] };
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
    if (a.routing === b.routing)
      return a.masterGain !== b.masterGain ? 'master' : undefined;
    const x = a.routing ?? defaultRouting,
      y = b.routing ?? defaultRouting;
    for (const key of [
      'crossfader',
      'echoGain',
      'roomGain',
      'feedback',
    ] as const)
      if (x[key] !== y[key]) return key;
    if (x.groups.length !== y.groups.length) return;
    const changed = y.groups.filter((group, i) => group !== x.groups[i]);
    if (changed.length !== 1) return;
    const group = changed[0],
      prev = x.groups.find((g) => g.id === group.id);
    return prev &&
      prev.name === group.name &&
      prev.mute === group.mute &&
      prev.gain !== group.gain
      ? 'group/' + group.id
      : undefined;
  }
  if (a.routing !== b.routing || a.masterGain !== b.masterGain) return;
  const i = b.tracks.findIndex((t, index) => t !== a.tracks[index]);
  if (
    i < 0 ||
    b.tracks.some((t, index) => t !== a.tracks[index] && index !== i)
  )
    return;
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
  for (const key of ['gain', 'pan'] as const)
    if (x[key] !== y[key]) return x.id + '/' + key;
  for (const key of ['echo', 'room'] as const)
    if ((x.route?.[key] ?? 0) !== (y.route?.[key] ?? 0))
      return x.id + '/' + key;
  if (x.devices !== y.devices) {
    const fields = Object.keys(y.devices ?? {}) as (keyof NonNullable<
      typeof y.devices
    >)[];
    const keys = fields.filter((key) => x.devices?.[key] !== y.devices?.[key]);
    if (keys.length === 1 && typeof y.devices?.[keys[0]] === 'number')
      return x.id + '/device/' + keys[0];
  }
}
function weight(s: TimelineState) {
  let count = s.assets.length + s.tempo.length;
  for (const t of s.tracks) {
    count += t.sections.length + t.takes.length;
    for (const k of t.takes) count += k.warp.length;
  }
  return count;
}
const weights = new WeakMap<TimelineState, number>();
function timelineWeight(timeline: TimelineState) {
  const cached = weights.get(timeline);
  if (cached !== undefined) return cached;
  const size = weight(timeline);
  weights.set(timeline, size);
  return size;
}

function bounded(points: Point[]) {
  let studioCount = 0,
    audioCount = 0,
    audioWeight = 0;
  const keep: Point[] = [];
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    if (point.studio) studioCount++;
    if (point.timeline) {
      audioCount++;
      audioWeight += timelineWeight(point.timeline);
    }
    if (
      (point.studio && studioCount > 24) ||
      (point.timeline &&
        (audioCount > 32 || (audioCount > 1 && audioWeight > 300000)))
    ) {
      // Rewinding either workspace beyond an inaccessible joint edit would split the song.
      if (point.studio && point.timeline) break;
      continue;
    }
    keep.push(point);
  }
  return keep.reverse();
}

function nextIndex(points: Point[], scope: EditScope) {
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i];
    if (p.studio && p.timeline) return i === points.length - 1 ? i : -1;
    if (scope === 'song') return -1;
    if (p[scope]) return i;
  }
  return -1;
}

function remainingRedo(points: Point[], scope: EditScope) {
  if (scope === 'song') return [];
  // A new edit discards the redo branch of its own workspace. Independent edits
  // from the other workspace survive up to the first joint redo boundary.
  const keep: Point[] = [];
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    if (point.studio && point.timeline) break;
    if (!point[scope]) keep.push(point);
  }
  return keep.reverse();
}

export class ArrangementHistory {
  private state: Snapshot;
  private listeners = new Set<() => void>();
  private lastMix?: { key: string; at: number };

  constructor(studio: StudioState, timeline: TimelineState) {
    this.state = { studio, timeline, past: [], future: [] };
  }

  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private publish(next: Snapshot) {
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  restore(studio: StudioState, timeline: TimelineState) {
    this.lastMix = undefined;
    this.publish({ studio, timeline, past: [], future: [] });
  }

  setStudio = (value: StudioState, edit?: TempoChange | 'keep-song-length') => {
    const tempo = typeof edit === 'object' ? edit : undefined;
    const s = this.state;
    if (s.studio === value) return;
    const studio = edit ? value : withEditedStudioEnd(s.studio, value);
    const key = tempo ? undefined : sliderKey(s.studio, studio);
    const now = performance.now();
    const group =
      key && this.lastMix?.key === key && now - this.lastMix.at < 600;
    this.lastMix = key ? { key, at: now } : undefined;
    this.publish({
      ...s,
      studio,
      past: group ? s.past : bounded([...s.past, { studio: s.studio, tempo }]),
      future: remainingRedo(s.future, 'studio'),
    });
  };

  setTimeline = (
    edit: TimelineState | ((value: TimelineState) => TimelineState),
  ) => {
    const s = this.state;
    const timeline = typeof edit === 'function' ? edit(s.timeline) : edit;
    if (timeline === s.timeline) return;
    this.lastMix = undefined;
    this.publish({
      ...s,
      timeline,
      past: bounded([...s.past, { timeline: s.timeline }]),
      future: remainingRedo(s.future, 'timeline'),
    });
  };

  setSong = (previous: Song, next: Song) => {
    const s = this.state;
    if (previous.studio !== s.studio || previous.timeline !== s.timeline)
      throw Error('The song changed. Select the range again.');
    if (s.studio === next.studio && s.timeline === next.timeline)
      throw Error('This range contains no song time to edit.');
    this.lastMix = undefined;
    this.publish({
      ...next,
      past: bounded([...s.past, { studio: s.studio, timeline: s.timeline }]),
      future: [],
    });
  };

  target(scope: EditScope, direction: HistoryDirection): EditScope | undefined {
    const points = direction === 'undo' ? this.state.past : this.state.future;
    const p = points[nextIndex(points, scope)];
    return !p
      ? undefined
      : p.studio && p.timeline
        ? 'song'
        : p.studio
          ? 'studio'
          : 'timeline';
  }

  songStepBlock(direction: HistoryDirection) {
    const stack = direction === 'undo' ? this.state.past : this.state.future;
    const blocking = new Set<string>();
    for (let i = stack.length - 1; i >= 0; i--) {
      const point = stack[i];
      if (point.studio && point.timeline) {
        if (!blocking.size) return;
        const action = direction === 'undo' ? 'Undo' : 'Redo';
        return (
          action +
          ' the intervening ' +
          [...blocking].join(' and ') +
          ' edits first.'
        );
      }
      blocking.add(point.studio ? 'Studio' : 'Timeline');
    }
  }

  move(scope: EditScope, direction: HistoryDirection, bpm: number) {
    const s = this.state,
      back = direction === 'undo';
    const source = back ? s.past : s.future;
    const index = nextIndex(source, scope);
    if (index < 0) return;
    const p = source[index];
    const expected = back ? p.tempo?.after : p.tempo?.before;
    // A later performance tempo edit is independent of an imported Studio song.
    const tempo = bpm === expected ? p.tempo : undefined;
    const opposite: Point = {
      ...(p.studio && { studio: s.studio }),
      ...(p.timeline && { timeline: s.timeline }),
      tempo,
    };
    const rest = [...source.slice(0, index), ...source.slice(index + 1)];
    const returning = bounded([...(back ? s.future : s.past), opposite]);
    this.lastMix = undefined;
    this.publish({
      studio: p.studio ?? s.studio,
      timeline: p.timeline ?? s.timeline,
      past: back ? rest : returning,
      future: back ? returning : rest,
    });
    return {
      song: !!(p.studio && p.timeline),
      tempo: back ? tempo?.before : tempo?.after,
    };
  }
}
