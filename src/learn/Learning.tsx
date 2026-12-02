import { showAppModal } from '../ui/modalVisibility';
import { createPortal } from 'react-dom';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  AudioLines,
  BookOpen,
  Check,
  ChevronRight,
  CirclePlay,
  GraduationCap,
  Headphones,
  PanelTop,
  Pause,
  Piano,
  SlidersHorizontal,
  Layers3,
  X,
} from 'lucide-react';
import {
  advanceLearn,
  blankLearnState,
  LEARN_STORAGE,
  observeLearnActions,
  parseLearnState,
} from './model';
import type { LearnCommand, LearnDestination, LearnState, Lesson, LessonRun } from './model';
import { DESTINATION_LABELS, LESSONS } from './lessons';
import { INSTRUMENT_LESSONS, LEARNING_CATALOG } from './instrumentLessons';
import { useLessonPanelHost } from './panelHost';
import { LEARNING_PATHS } from './paths';
import { helpResults, LESSON_TERMS } from './search';
import { navigateResults } from './resultKeys';
import './learn.css';

export interface LearningProps {
  scope?: 'instrument' | 'all';
  libraryOpen: boolean;
  onLibraryChange: (open: boolean, origin?: HTMLElement) => void;
  returnTarget?: HTMLElement | null;
  onNavigate: (destination: LearnDestination) => void;
  audioRunning: boolean;
  hidden?: boolean;
  panelHost?: HTMLElement | null;
  onHandbook?: (query?: string) => void;
  initialQuery?: string;
}

const GROUPS = ['Play', 'Create', 'Studio', 'Timeline', 'Connect & share'] as const;
const icons = {
  Play: Piano,
  Create: AudioLines,
  Studio: SlidersHorizontal,
  Timeline: Layers3,
  'Connect & share': Headphones,
};
function readState() {
  try {
    const raw = localStorage.getItem(LEARN_STORAGE);
    const state = parseLearnState(raw, LEARNING_CATALOG);
    if (!raw && localStorage.getItem('chromaforge.guide') === 'seen') state.dismissed = true;
    return state;
  } catch {
    return blankLearnState();
  }
}
function reduce(state: LearnState, command: LearnCommand) {
  return advanceLearn(state, command, LEARNING_CATALOG);
}
function practiced(run?: LessonRun) {
  return run?.marks.filter((mark) => mark === 'practiced').length ?? 0;
}
function mastered(run?: LessonRun) {
  return run?.learned.filter(Boolean).length ?? 0;
}

interface LibraryProps {
  scope: 'instrument' | 'all';
  returnTarget?: HTMLElement | null;
  state: LearnState;
  onBegin: (lesson: Lesson, replay: boolean, path?: string) => void;
  close: () => void;
  dismiss: () => void;
  onHandbook?: (query?: string) => void;
  initialQuery?: string;
}
function Library({ scope, state, onBegin, close, dismiss, onHandbook, returnTarget, initialQuery = '' }: LibraryProps) {
  const lessons = scope === 'instrument' ? INSTRUMENT_LESSONS : LESSONS;
  const paths = scope === 'instrument' ? [] : LEARNING_PATHS;
  const dialog = useRef<HTMLDialogElement>(null);
  const [group, setGroup] = useState<Lesson['group'] | 'All'>('All');
  const [query, setQuery] = useState(initialQuery);
  const [pathId, setPath] = useState(initialQuery || scope === 'instrument' ? '' : (state.path ?? ''));
  const path = paths.find((p) => p.id === pathId);
  const cards = useRef<HTMLDivElement>(null);
  const results = useMemo(() => {
    const course = path ? path.lessons.map((id) => lessons.find((l) => l.id === id)!) : lessons;
    return helpResults(
      course.filter((l) => group === 'All' || l.group === group),
      query,
      (l) => ({
        title: l.title,
        terms: LESSON_TERMS[l.id],
        text: [l.intro, l.group, ...l.steps.map((s) => s.instruction)].join(' '),
      }),
    );
  }, [path, group, query, lessons]);
  useLayoutEffect(() => {
    const element = dialog.current;
    // Safari leaves pointer-opened buttons unfocused. Keep the original trigger
    // when switching between the handbook and interactive lessons.
    const opener = returnTarget ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const closeModal = element && showAppModal(element);
    return () => {
      closeModal?.();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  const complete = lessons.filter((l) => mastered(state.runs[l.id]) === l.steps.length).length;
  return (
    <dialog
      ref={dialog}
      className="cf-learn-library"
      aria-labelledby="cf-learn-library-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header className="cf-learn-library-head">
        <div className="cf-learn-title">
          <BookOpen aria-hidden="true" />
          <div>
            <h2 id="cf-learn-library-title">Learn CHROMAFORGE</h2>
            <p>{scope === 'instrument' ? 'Three short lessons: play, capture and export.' : 'Short lessons you play on the instrument.'}</p>
          </div>
        </div>
        <button type="button" aria-label="Close lessons" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="cf-learn-library-body">
        <div className="cf-learn-library-stats">
          <span>
            {complete} of {lessons.length} lessons practiced
          </span>
          <progress aria-label="Lessons practiced" max={lessons.length} value={complete} />
        </div>
        <div className="cf-learn-discovery">
          <label>
            Find a lesson
            <input
              type="search"
              aria-label="Search lessons"
              placeholder={scope === 'instrument' ? 'Try “phrase” or “WAV”' : 'Try “phone WAV” or “mixdown”'}
              value={query}
              maxLength={180}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' && results.length) {
                  e.preventDefault();
                  cards.current?.querySelector('button')?.focus();
                }
              }}
            />
          </label>
          {scope === 'all' && <label>
            Learning path
            <select
              value={pathId}
              onChange={(e) => {
                setPath(e.target.value);
                setGroup('All');
              }}
            >
              <option value="">All lessons</option>
              {paths.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} · {p.level}
                </option>
              ))}
            </select>
          </label>}
        </div>
        {path && <p className="cf-learn-path-goal">{path.goal}</p>}
        <div className="cf-learn-filters" aria-label="Lesson topics" role="group">
          {(['All', ...GROUPS] as const).filter((name) => name === 'All' || lessons.some((lesson) => lesson.group === name)).map((name) => (
            <button
              type="button"
              key={name}
              aria-pressed={name === group}
              onClick={() => setGroup(name)}
            >
              {name}
            </button>
          ))}
        </div>
        {(query || path || group !== 'All') && (
          <div className="cf-learn-results">
            <span role="status">
              {results.length} {results.length === 1 ? 'lesson' : 'lessons'} found
            </span>
            <button
              type="button"
              onClick={() => {
                setGroup('All');
                setPath('');
                setQuery('');
              }}
            >
              Clear filters
            </button>
          </div>
        )}
        {!results.length && (
          <p>Try a control name such as “filter”, or look for instructions in the handbook.</p>
        )}
        <div className="cf-learn-grid" ref={cards} onKeyDown={navigateResults}>
          {results.map((lesson) => {
            const Icon = icons[lesson.group],
              run = state.runs[lesson.id];
            const ended = !!run && run.position >= lesson.steps.length,
              count = mastered(run);
            const action = ended ? 'Replay' : run ? 'Resume' : 'Start';
            const status = !run
              ? lesson.steps.length + ' steps'
              : ended && count === lesson.steps.length
                ? 'Practiced'
                : count + '/' + lesson.steps.length + ' practiced';
            return (
              <button
                type="button"
                key={lesson.id}
                className="cf-learn-card"
                aria-label={action + ' lesson: ' + lesson.title}
                onClick={() => onBegin(lesson, ended, path?.id)}
              >
                <div className="cf-learn-card-meta">
                  <Icon size={16} aria-hidden="true" />
                  <span>
                    {path
                      ? path.lessons.indexOf(lesson.id) + 1 + ' / ' + path.lessons.length + ' · '
                      : ''}
                    {lesson.group}
                  </span>
                  <span>{status}</span>
                </div>
                <strong>{lesson.title}</strong>
                <span className="cf-learn-intro">{lesson.intro}</span>
                <span className="cf-learn-card-action">
                  {action}
                  <ChevronRight size={14} aria-hidden="true" />
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <footer>
        {onHandbook ? (
          <button type="button" onClick={() => onHandbook(query.trim())}>
            <BookOpen size={14} aria-hidden="true" />{' '}
            {query.trim() ? 'Search handbook' : 'Handbook'}
          </button>
        ) : (
          <span>You can pause, skip, or replay every lesson.</span>
        )}
        <button type="button" onClick={dismiss}>
          Skip all tutorials
        </button>
      </footer>
    </dialog>
  );
}

export function Learning({
  scope = 'all',
  libraryOpen,
  onLibraryChange,
  returnTarget,
  onNavigate,
  audioRunning,
  hidden = false,
  panelHost,
  initialQuery,
  onHandbook,
}: LearningProps) {
  const lessons = scope === 'instrument' ? INSTRUMENT_LESSONS : LESSONS;
  const activePanelHost = useLessonPanelHost() ?? panelHost;
  const [state, dispatch] = useReducer(reduce, undefined, readState);
  const [saveFailed, setSaveFailed] = useState(false);
  const [message, setMessage] = useState('');
  const coachTitle = useRef<HTMLHeadingElement>(null);
  const requestFocus = useRef<'coach' | 'entry' | null>(null);
  const active = lessons.find((lesson) => lesson.id === state.active);
  const path = scope === 'all' ? LEARNING_PATHS.find((p) => p.id === state.path) : undefined;
  const sequence = scope === 'instrument' ? lessons.map((lesson) => lesson.id) : path?.lessons;
  const nextId = active && sequence && sequence[sequence.indexOf(active.id) + 1];
  const nextLesson = nextId && lessons.find((l) => l.id === nextId);
  const run = active && state.runs[active.id];
  const step = active && run ? active.steps[run.position] : undefined;
  useEffect(() => {
    try {
      localStorage.setItem(LEARN_STORAGE, JSON.stringify(state));
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }, [state]);

  useLayoutEffect(() => {
    if (!step || libraryOpen) return;
    return observeLearnActions((action) => {
      if (action === step.action) dispatch({ type: 'report', action });
    });
  }, [step, libraryOpen]);
  // An already-running AudioContext satisfies the first step. Never require
  // stopping a musician's audio in order to take or replay a lesson.
  useEffect(() => {
    if (audioRunning && step?.action === 'audio-ready' && run?.marks[run.position] !== 'practiced')
      dispatch({ type: 'report', action: 'audio-ready' });
  }, [audioRunning, step, run]);
  useLayoutEffect(() => {
    if (libraryOpen || !requestFocus.current) return;
    const target =
      requestFocus.current === 'coach'
        ? coachTitle.current
        : document.querySelector<HTMLButtonElement>('button[aria-label="Learn"]');
    if (target) {
      requestFocus.current = null;
      target.focus({ preventScroll: true });
    }
  }, [libraryOpen, active, state.dismissed, run?.position]);
  const begin = useCallback(
    (lesson: Lesson, replay = false, path?: string) => {
      requestFocus.current = 'coach';
      setMessage('');
      dispatch({ type: 'begin', id: lesson.id, replay, path });
      onLibraryChange(false);
    },
    [onLibraryChange],
  );
  const dismiss = () => {
    requestFocus.current = 'entry';
    dispatch({ type: 'dismiss' });
    onLibraryChange(false);
    setMessage('Tutorial prompts dismissed. Lessons remain available in Learn.');
  };
  const pause = () => {
    requestFocus.current = 'entry';
    dispatch({ type: 'pause' });
    setMessage(step ? 'Lesson paused. Open Learn to resume.' : 'Returned to the instrument.');
  };
  if (hidden && !libraryOpen) return null;
  return (
    <>
      <span className="cf-learn-sr" role="status">
        {message}
      </span>
      {!hidden && !active && !state.dismissed && (
        <section className="cf-learning cf-learn-invite" aria-label="Optional first lesson">
          <span className="cf-learn-emblem">
            <GraduationCap aria-hidden="true" size={22} />
          </span>
          <div>
            <h2>First time playing?</h2>
            <p>Start audio and play your first note in two steps.</p>
          </div>
          <div className="cf-learn-buttons">
            <button type="button" className="cf-learn-primary" onClick={() => begin(lessons[0])}>
              Start first lesson <ArrowRight size={14} />
            </button>
            <button type="button" className="cf-learn-text" onClick={dismiss}>
              Skip all tutorials
            </button>
          </div>
        </section>
      )}
      {!hidden && active && run && (
        <section aria-label="Lesson coach" className="cf-learning cf-learn-coach">
          <div className="cf-learn-topline">
            <span>
              <BookOpen size={14} aria-hidden="true" />
              {path ? path.title + ' · ' : ''}
              {active.title}
            </span>
            <div>
              <button type="button" className="cf-learn-text" onClick={(event) => onLibraryChange(true, event.currentTarget)}>
                All lessons
              </button>
              <button
                type="button"
                className="cf-learn-text"
                onClick={pause}
                aria-label="Pause and exit lesson"
              >
                <Pause size={13} aria-hidden="true" /> Exit lesson
              </button>
            </div>
          </div>
          {step ? (
            <>
              <div className="cf-learn-step-line">
                <span className="cf-learn-step-count">
                  Step {run.position + 1} / {active.steps.length}
                </span>
                <h3 ref={coachTitle} tabIndex={-1}>
                  {step.title}
                </h3>
              </div>
              <p>{step.instruction}</p>
              <div className="cf-learn-coach-actions">
                <button
                  type="button"
                  className="cf-learn-location"
                  onClick={() => onNavigate(step.location)}
                >
                  <PanelTop size={14} aria-hidden="true" /> Show {scope === 'instrument' && step.location === 'projects' ? 'Sketches' : DESTINATION_LABELS[step.location]}
                </button>
                <div>
                  <button
                    type="button"
                    className="cf-learn-text"
                    aria-label="Previous step"
                    disabled={run.position === 0}
                    onClick={() => dispatch({ type: 'back' })}
                  >
                    <ArrowLeft size={14} aria-hidden="true" /> Back
                  </button>
                  {run.marks[run.position] ? (
                    <button type="button" onClick={() => dispatch({ type: 'forward' })}>
                      Next step <ArrowRight size={14} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="cf-learn-text"
                      onClick={() => dispatch({ type: 'skip' })}
                    >
                      Skip step <ChevronRight size={14} />
                    </button>
                  )}
                </div>
              </div>
              <span className="cf-learn-sr" aria-live="polite" aria-atomic="true">
                Step {run.position + 1} of {active.steps.length}. {step.title}. {step.instruction}
              </span>
            </>
          ) : (
            <div className="cf-learn-finished">
              <div>
                <h3 ref={coachTitle} tabIndex={-1}>
                  <Check size={18} aria-hidden="true" />
                  {practiced(run) === active.steps.length ? 'Lesson complete' : 'Lesson finished'}
                </h3>
                <p role="status">
                  {practiced(run)} of {active.steps.length} steps practiced.
                </p>
              </div>
              <div className="cf-learn-buttons">
                {nextLesson && (
                  <button type="button" onClick={() => begin(nextLesson, false, path?.id)}>
                    Next lesson · {nextLesson.title} <ArrowRight size={14} />
                  </button>
                )}
                <button type="button" onClick={() => begin(active, true, path?.id)}>
                  <CirclePlay size={14} /> Replay lesson
                </button>
                <button type="button" className="cf-learn-primary" onClick={pause}>
                  Return to instrument
                </button>
              </div>
            </div>
          )}
          {saveFailed && (
            <small className="cf-learn-save-error">
              Browser storage is unavailable. Lesson progress will last for this tab.
            </small>
          )}
        </section>
      )}
      {activePanelHost &&
        !hidden &&
        !libraryOpen &&
        active &&
        run &&
        createPortal(
          <aside className="cf-learn-panel-hint" aria-label="Current lesson step">
            <BookOpen size={15} aria-hidden="true" />
            <div aria-live="polite" aria-atomic="true">
              <strong>
                {step
                  ? 'Step ' + (run.position + 1) + '/' + active.steps.length + ' · ' + step.title
                  : 'Lesson finished'}
              </strong>
              <p>
                {step
                  ? step.instruction
                  : practiced(run) + ' of ' + active.steps.length + ' steps practiced.'}
              </p>
            </div>
            {step && (
              <button type="button" onClick={() => dispatch({ type: 'skip' })}>
                Skip step
              </button>
            )}
          </aside>,
          activePanelHost,
        )}
      {libraryOpen && (
        <Library
          scope={scope}
          returnTarget={returnTarget}
          state={state}
          onBegin={begin}
          initialQuery={initialQuery}
          close={() => onLibraryChange(false)}
          dismiss={dismiss}
          onHandbook={
            onHandbook &&
            ((query) => {
              onLibraryChange(false);
              onHandbook(query);
            })
          }
        />
      )}
    </>
  );
}
