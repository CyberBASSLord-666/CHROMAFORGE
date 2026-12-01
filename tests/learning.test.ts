import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { LESSONS } from '../src/learn/lessons';
import {
  advanceLearn,
  blankLearnState,
  observeLearnActions,
  parseLearnState,
  reportLearnAction,
  type LearnCommand,
} from '../src/learn/model';
const evolve = (state: ReturnType<typeof blankLearnState>, ...commands: LearnCommand[]) =>
  commands.reduce((current, command) => advanceLearn(current, command, LESSONS), state);
const current = (state: ReturnType<typeof blankLearnState>) => state.runs['first-note'];

// Persisted 1.17 lesson identities: adding lessons must never steal practice credit.
const LEGACY_LESSONS = new Set([
  "first-note",
  "pad-expression",
  "color-surface",
  "browse-sounds",
  "design-sound",
  "record-loop",
  "recall-take",
  "edit-notes",
  "launch-arrange",
  "studio-midi-song",
  "sample-instrument",
  "studio-conductor",
  "deliver-arrangement",
  "timeline-record",
  "timeline-comp",
  "timeline-warp",
  "timeline-export",
  "hardware-midi",
  "record-wav",
  "save-project",
  "export-midi",
  "perform-clip-launches",
  "record-live-mix",
  "shape-track-effects",
  "reverse-a-take",
  "move-a-passage",
  "draw-mix-movement",
  "edit-whole-song-time",
  "song-time-clipboard",
  "punch-a-take",
  "build-midi-device",
  "mpe-fingerboard",
  "phone-first-wav",
  "arrange-notes-and-audio",
  "build-user-instrument",
  "multisample-dynamics",
  "controller-expression",
  "pattern-to-song",
  "automate-phrase",
  "mix-and-deliver",
  "fm-articulation",
  "transfer-recording-collection",
  "shape-a-drum-pad"
]);

test('lesson credits only the matching activity, preserves evidence across replay, and distinguishes skipped work', () => {
  const started = evolve(blankLearnState(), { type: 'begin', id: 'first-note' });
  assert.equal(
    evolve(started, { type: 'forward' }, { type: 'report', action: 'note-played' }),
    started,
  );
  const partial = evolve(started, { type: 'report', action: 'audio-ready' }, { type: 'skip' });
  assert.deepEqual(current(partial).marks, ['practiced', 'skipped']);
  assert.deepEqual(current(partial).learned, [true, false]);
  const replay = evolve(partial, { type: 'begin', id: 'first-note', replay: true });
  assert.deepEqual(current(replay).marks, [null, null]);
  assert.deepEqual(current(replay).learned, [true, false]);
  const done = evolve(
    replay,
    { type: 'report', action: 'audio-ready' },
    { type: 'report', action: 'note-played' },
  );
  assert.deepEqual(current(done).learned, [true, true]);
  assert.equal(current(done).position, 2);
  assert.deepEqual(current(evolve(done, { type: 'back' })).learned, [true, true]);
});

test('pause, resume, previous and dismiss persist, including during an incomplete lesson', () => {
  const started = evolve(
    blankLearnState(),
    { type: 'begin', id: 'first-note' },
    { type: 'report', action: 'audio-ready' },
    { type: 'pause' },
  );
  assert.equal(started.active, null);
  const restored = parseLearnState(JSON.stringify(started), LESSONS);
  assert.deepEqual(restored, started);
  const resumed = evolve(
    restored,
    { type: 'begin', id: 'first-note' },
    { type: 'back' },
    { type: 'forward' },
  );
  assert.equal(current(resumed).position, 1);
  const skippedAll = evolve(resumed, { type: 'dismiss' });
  assert.equal(skippedAll.dismissed, true);
  assert.equal(skippedAll.active, null);
  assert.deepEqual(current(skippedAll).marks, ['practiced', null]);
});

test('unrecognized saved data cannot block lessons or move past a step without evidence', () => {
  assert.deepEqual(parseLearnState('{"version":2}', LESSONS), blankLearnState());
  assert.deepEqual(parseLearnState('bad json', LESSONS), blankLearnState());
  const loaded = parseLearnState(
    JSON.stringify({
      version: 1,
      active: 'first-note',
      runs: { 'first-note': { position: 500, marks: ['bad', 'bad'] } },
    }),
    LESSONS,
  );
  assert.equal(current(loaded).position, 0);
  assert.deepEqual(current(loaded).marks, [null, null]);
  assert.equal(evolve(loaded, { type: 'begin', id: 'missing' }), loaded);
});

test('completed engine actions reach current observers and cleanup detaches them', () => {
  const seen: string[] = [];
  const stop = observeLearnActions((action) => seen.push(action));
  reportLearnAction('audio-ready');
  stop();
  reportLearnAction('note-played');
  assert.deepEqual(seen, ['audio-ready']);
});

test('all lessons have stable unique IDs, actionable steps and navigable targets', () => {
  assert.equal(LESSONS.length, 67);
  assert.equal(
    LESSONS.reduce((n, l) => n + l.steps.length, 0),
    205,
  );
  assert.equal(new Set(LESSONS.map((l) => l.id)).size, LESSONS.length);
  for (const lesson of LESSONS) {
    assert.ok(lesson.steps.length);
    for (const step of lesson.steps) {
      assert.ok(step.action && step.location && step.instruction.length > 20);
    }
  }
});

test('an existing library keeps its practice credit when timeline lessons are introduced', () => {
  const earlier = LESSONS.filter((lesson) => lesson.group !== 'Timeline');
  let saved = advanceLearn(blankLearnState(), { type: 'begin', id: 'first-note' }, earlier);
  saved = advanceLearn(saved, { type: 'report', action: 'audio-ready' }, earlier);
  saved = advanceLearn(saved, { type: 'report', action: 'note-played' }, earlier);
  const upgraded = parseLearnState(JSON.stringify(saved), LESSONS);
  assert.deepEqual(upgraded, saved);
  const take = evolve(upgraded, { type: 'begin', id: 'timeline-record' });
  assert.equal(evolve(take, { type: 'report', action: 'timeline-exported' }), take);
  const recorded = evolve(take, { type: 'report', action: 'timeline-recorded' });
  const completed = evolve(recorded, { type: 'report', action: 'timeline-auditioned' });
  assert.deepEqual(completed.runs['timeline-record'].marks, ['practiced', 'practiced']);
  assert.deepEqual(completed.runs['first-note'].learned, [true, true]);
});

test('a selected course resumes after reload and ordinary lesson browsing clears the course', async () => {
  const { LEARNING_PATHS } = await import('../src/learn/paths');
  for (const path of LEARNING_PATHS) {
    assert.equal(new Set(path.lessons).size, path.lessons.length);
    assert.ok(path.lessons.every((id) => LESSONS.some((l) => l.id === id)));
  }
  const start = evolve(
    blankLearnState(),
    { type: 'begin', id: 'phone-first-wav', path: 'first-recording' },
    { type: 'report', action: 'audio-ready' },
    { type: 'pause' },
  );
  const restored = parseLearnState(JSON.stringify(start), LESSONS);
  assert.equal(restored.path, 'first-recording');
  assert.equal(restored.runs['phone-first-wav'].position, 1);
  const independent = evolve(restored, {
    type: 'begin',
    id: 'fm-articulation',
    path: 'first-recording',
  });
  assert.equal(independent.path, undefined);
});

test('search ranks task phrases, partial terms and aliases and omits misses', async () => {
  const { helpResults, LESSON_TERMS } = await import('../src/learn/search');
  const find = (query: string) =>
    helpResults(LESSONS, query, (l) => ({
      title: l.title,
      text: l.intro + ' ' + l.steps.map((s) => s.instruction).join(' '),
      terms: LESSON_TERMS[l.id],
    })).map((x) => x.id);
  assert.equal(find('how do I save a WAV on my phone')[0], 'phone-first-wav');
  assert.equal(find('mîxdown')[0], 'mix-and-deliver');
  assert.equal(find('chromatake')[0], 'transfer-recording-collection');
  assert.equal(find('snare cutoff')[0], 'shape-a-drum-pad');
  assert.ok(find('usb fader').includes('controller-expression'));
  assert.ok(find('microphone').includes('timeline-record'));
  assert.deepEqual(find('unmatchable87813'), []);
});

test('the handbook distinguishes missing downloads from browsing, renaming and measuring saved takes', async () => {
  const { readFile } = await import('node:fs/promises');
  const { CHAPTER_TERMS, helpResults } = await import('../src/learn/search');
  const markdown = await readFile(new URL('../docs/HANDBOOK.md', import.meta.url), 'utf8');
  const chapters = markdown.split(/^## /m).slice(1).map((section) => {
    const title = section.slice(0, section.indexOf('\n')).trim();
    return { title, text: section, terms: CHAPTER_TERMS[title] };
  });
  const troubleshooting = 'Find a missing recording or silent output';
  const recordings = 'Find, rename and download recordings';
  for (const [query, expected] of [
    ['missing download', troubleshooting],
    ['download missing', troubleshooting],
    ['lost WAV', troubleshooting],
    ['older takes', recordings],
    ['rename recording', recordings],
    ['recording levels', recordings],
  ]) {
    assert.equal(helpResults(chapters, query, (chapter) => chapter)[0]?.title, expected, query);
  }
});

test('the two recording and drum lessons leave all 38 prior lessons intact and require their own actions', () => {
  const additions = ['shape-a-drum-pad', 'transfer-recording-collection'];
  const later = ['perform-clip-launches', 'record-live-mix', 'shape-track-effects'];
  const oldCatalog = LESSONS.filter((lesson) => LEGACY_LESSONS.has(lesson.id) && !additions.includes(lesson.id) && !later.includes(lesson.id));
  assert.equal(oldCatalog.length, 38);
  assert.equal(oldCatalog.reduce((sum, lesson) => sum + lesson.steps.length, 0), 110);
  let previous = advanceLearn(blankLearnState(), { type: 'begin', id: 'first-note' }, oldCatalog);
  previous = advanceLearn(previous, { type: 'report', action: 'audio-ready' }, oldCatalog);
  assert.deepEqual(parseLearnState(JSON.stringify(previous), LESSONS), previous);
  for (const id of additions) {
    const actions = LESSONS.find((lesson) => lesson.id === id)!.steps.map((step) => step.action);
    let state = evolve(previous, { type: 'begin', id });
    assert.equal(evolve(state, { type: 'report', action: 'wav-requested' }), state);
    assert.equal(evolve(state, { type: 'report', action: actions[1] }), state);
    for (const action of actions) state = evolve(state, { type: 'report', action });
    assert.ok(state.runs[id].learned.every(Boolean));
    const replay = evolve(state, { type: 'begin', id, replay: true }, { type: 'skip' });
    assert.deepEqual(replay.runs[id].learned, actions.map(() => true));
    assert.equal(replay.runs[id].marks[0], 'skipped');
    assert.deepEqual(replay.runs['first-note'], previous.runs['first-note']);
  }
});
