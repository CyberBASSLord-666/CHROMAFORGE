import { LEARNING_PATHS } from './paths';

export type LearnAction =
  | 'user-stereo-samples-added'
  | 'user-stereo-zone-auditioned'
  | 'drum-pad-devices-edited'
  | 'drum-pad-effects-played'
  | 'fm4-voiced'
  | 'fm4-algorithm'
  | 'fm4-operator'
  | 'rack-macro-edited'
  | 'rack-macro-mapped'
  | 'rack-variation-saved'
  | 'rack-variation-recalled'
  | 'native-chain-assigned'
  | 'scene-capture-applied'
  | 'studio-groove-assigned'
  | 'studio-groove-adjusted'
  | 'studio-groove-bypassed'
  | 'studio-groove-committed'
  | 'group-devices-edited'
  | 'return-devices-edited'
  | 'delay-effect-edited'
  | 'chorus-effect-edited'
  | 'reverb-effect-edited'
  | 'compressor-effect-edited'
  | 'gate-effect-edited'
  | 'effect-rack-edited'
  | 'effect-parameter-automated'
  | 'timeline-devices-edited'
  | 'input-monitor-started'
  | 'input-monitor-stopped'
  | 'clip-repeat-configured'
  | 'clip-repeat-used'
  | 'clip-jump-configured'
  | 'clip-jump-used'
  | 'scene-follow-edited'
  | 'scene-follow-used'
  | 'native-rack'
  | 'native-automation'
  | 'native-program'
  | 'clip-launch-edited'
  | 'clip-launch-used'
  | 'mix-capture-started'
  | 'mix-capture-applied'
  | 'track-effect-edited'
  | 'recording-tagged'
  | 'recording-backup-requested'
  | 'recording-backup-restored'
  | 'custom-drum-pad-played'
  | 'drum-pad-panned'
  | 'drum-pad-cutoff-edited'
  | 'shaped-drum-pad-played'
  | 'take-processed'
  | 'passage-exported'
  | 'passage-opened'
  | 'mixer-envelope-edited'
  | 'song-time-copied'
  | 'song-time-cut'
  | 'song-time-pasted'
  | 'song-time-inserted'
  | 'song-time-duplicated'
  | 'song-time-deleted'
  | 'song-time-undone'
  | 'punch-configured'
  | 'punch-recorded'
  | 'device-previewed'
  | 'device-applied'
  | 'device-saved'
  | 'mpe-pad-played'
  | 'mpe-note-shaped'
  | 'audio-ready'
  | 'note-played'
  | 'chord-played'
  | 'pressure-applied'
  | 'xy-changed'
  | 'user-samples-added'
  | 'user-zone-auditioned'
  | 'user-instrument-applied'
  | 'recorded-bank-selected'
  | 'recorded-soft-played'
  | 'recorded-hard-played'
  | 'preset-selected'
  | 'library-filtered'
  | 'preset-favorited'
  | 'patch-edited'
  | 'loop-recorded'
  | 'loop-played'
  | 'capture-recalled'
  | 'wav-started'
  | 'wav-exported'
  | 'roll-note-added'
  | 'roll-note-edited'
  | 'studio-midi-prepared'
  | 'studio-midi-imported'
  | 'studio-arrangement-played'
  | 'studio-clip-written'
  | 'studio-tempo-edited'
  | 'studio-meter-edited'
  | 'scene-launched'
  | 'clip-arranged'
  | 'song-region-placed'
  | 'song-source-notes'
  | 'song-audio-placed'
  | 'song-cursor-played'
  | 'mix-changed'
  | 'sample-loaded'
  | 'sample-edited'
  | 'song-exported'
  | 'timeline-recorded'
  | 'timeline-imported'
  | 'timeline-auditioned'
  | 'timeline-comped'
  | 'timeline-warped'
  | 'timeline-tempo-edited'
  | 'timeline-exported'
  | 'studio-demo'
  | 'midi-opened'
  | 'midi-connected'
  | 'midi-message'
  | 'project-saved'
  | 'project-exported'
  | 'midi-exported'
  | 'wav-previewed'
  | 'wav-requested'
  | 'midi-bound'
  | 'midi-control-applied'
  | 'studio-drum-written'
  | 'studio-mix-exported'
  | 'studio-stem-exported'
  | 'devices-edited'
  | 'pattern-loaded'
  | 'studio-clip-copied'
  | 'automation-edited'
  | 'fm-voiced'
  | 'envelope-edited';

export type LearnDestination =
  | 'handoff'
  | 'recordings'
  | 'performance'
  | 'presets'
  | 'design'
  | 'loop'
  | 'midi'
  | 'projects'
  | 'song-export'
  | 'midi-song'
  | 'pattern'
  | 'capture'
  | 'timeline'
  | 'piano-roll'
  | 'session'
  | 'arrange'
  | 'mixer';
export interface Step {
  title: string;
  instruction: string;
  action: LearnAction;
  location: LearnDestination;
}
export interface Lesson {
  id: string;
  title: string;
  intro: string;
  group: 'Play' | 'Create' | 'Studio' | 'Timeline' | 'Connect & share';
  steps: readonly Step[];
}
type Mark = 'practiced' | 'skipped' | null;
export interface LessonRun {
  position: number;
  marks: Mark[];
  learned: boolean[];
}
export interface LearnState {
  version: 1;
  dismissed: boolean;
  active: string | null;
  runs: Record<string, LessonRun>;
  path?: string;
}
export const LEARN_STORAGE = 'chromaforge.learning.v1';
export const blankLearnState = (): LearnState => ({
  version: 1,
  dismissed: false,
  active: null,
  runs: {},
});
const subscribers = new Set<(action: LearnAction) => void>();

/** Desktop, touch, and hardware enter here only after the real operation succeeds.
 * Synchronous and allocation-free when nobody is learning. */
export function reportLearnAction(action: LearnAction): void {
  for (const listener of subscribers) listener(action);
}
export function observeLearnActions(listener: (action: LearnAction) => void): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}
const fresh = (lesson: Lesson): LessonRun => ({
  position: 0,
  marks: Array.from(lesson.steps, () => null),
  learned: Array.from(lesson.steps, () => false),
});
export function parseLearnState(raw: string | null, catalog: readonly Lesson[]): LearnState {
  const clean = blankLearnState();
  if (!raw) return clean;
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== 'object' || !('version' in data) || data.version !== 1)
      return clean;
    const input = data as Partial<LearnState>;
    clean.dismissed = input.dismissed === true;
    if (LEARNING_PATHS.some((p) => p.id === input.path)) clean.path = input.path;
    for (const lesson of catalog) {
      const saved = input.runs?.[lesson.id];
      if (!saved || !Array.isArray(saved.marks) || !Number.isInteger(saved.position)) continue;
      const run = fresh(lesson);
      run.marks = run.marks.map((_, i) =>
        saved.marks[i] === 'practiced' || saved.marks[i] === 'skipped' ? saved.marks[i] : null,
      );
      run.learned = run.marks.map(
        (mark, i) =>
          mark === 'practiced' || (Array.isArray(saved.learned) && saved.learned[i] === true),
      );
      const firstPending = run.marks.findIndex((mark) => mark === null);
      run.position = Math.max(
        0,
        Math.min(saved.position, firstPending < 0 ? run.marks.length : firstPending),
      );
      clean.runs[lesson.id] = run;
      if (input.active === lesson.id) clean.active = lesson.id;
    }
  } catch {
    /* Custom browsing or a corrupt save still permits learning. */
  }
  return clean;
}

export type LearnCommand =
  | { type: 'begin'; id: string; replay?: boolean; path?: string }
  | { type: 'report'; action: LearnAction }
  | { type: 'back' | 'forward' | 'skip' | 'pause' | 'dismiss' };

export function advanceLearn(
  state: LearnState,
  command: LearnCommand,
  catalog: readonly Lesson[],
): LearnState {
  if (command.type === 'dismiss') return { ...state, dismissed: true, active: null };
  if (command.type === 'pause') return state.active ? { ...state, active: null } : state;
  if (command.type === 'begin') {
    const lesson = catalog.find((item) => item.id === command.id);
    if (!lesson) return state;
    const current = state.runs[lesson.id];
    const run =
      !current || command.replay || current.position >= lesson.steps.length
        ? fresh(lesson)
        : current;
    if (current && run !== current) run.learned = [...current.learned];
    const { path: previousPath, ...rest } = state;
    const path = LEARNING_PATHS.find((p) => p.id === command.path && p.lessons.includes(lesson.id));
    return {
      ...rest,
      ...(path ? { path: path.id } : {}),
      dismissed: true,
      active: lesson.id,
      runs: { ...state.runs, [lesson.id]: run },
    };
  }
  const lesson = catalog.find((item) => item.id === state.active);
  if (!lesson) return state;
  const current = state.runs[lesson.id];
  if (!current) return state;
  const at = current.position;
  const step = lesson.steps[at];
  let next: LessonRun;
  if (command.type === 'back') {
    if (!at) return state;
    next = { ...current, position: at - 1 };
  } else {
    if (!step) return state;
    if (command.type === 'report' && command.action !== step.action) return state;
    if (command.type === 'forward' && !current.marks[at]) return state;
    const marks = [...current.marks];
    if (command.type === 'report') marks[at] = 'practiced';
    if (command.type === 'skip' && !marks[at]) marks[at] = 'skipped';
    const learned = [...current.learned];
    if (command.type === 'report') learned[at] = true;
    next = { marks, learned, position: at + 1 };
  }
  return { ...state, runs: { ...state.runs, [lesson.id]: next } };
}
