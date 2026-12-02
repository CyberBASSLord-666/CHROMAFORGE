import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { INSTRUMENT_LESSONS, LEARNING_CATALOG } from '../src/learn/instrumentLessons';
import { LESSONS } from '../src/learn/lessons';
import {
  advanceLearn,
  blankLearnState,
  parseLearnState,
  type LearnAction,
  type LearnCommand,
  type LearnState,
} from '../src/learn/model';

const evolve = (state: LearnState, ...commands: LearnCommand[]) =>
  commands.reduce((current, command) => advanceLearn(current, command, LEARNING_CATALOG), state);
const report = (action: LearnAction): LearnCommand => ({ type: 'report', action });
const reload = (state: LearnState) => parseLearnState(JSON.stringify(state), LEARNING_CATALOG);

test('focused lessons stay within instrument controls while retaining the legacy catalog', () => {
  assert.deepEqual(INSTRUMENT_LESSONS.map((lesson) => lesson.id), [
    'first-note', 'record-loop', 'focused-handoff',
  ]);
  assert.equal(INSTRUMENT_LESSONS.reduce((sum, lesson) => sum + lesson.steps.length, 0), 8);
  const destinations = new Set(['performance', 'loop', 'projects', 'handoff']);
  for (const lesson of INSTRUMENT_LESSONS) {
    assert.ok(lesson.group !== 'Studio' && lesson.group !== 'Timeline');
    for (const step of lesson.steps)
      assert.ok(destinations.has(step.location), `${lesson.id} needs ${step.location}`);
  }
  assert.equal(LESSONS.length, 67);
  assert.equal(LESSONS.reduce((sum, lesson) => sum + lesson.steps.length, 0), 205);
  assert.equal(new Set(LEARNING_CATALOG.map((lesson) => lesson.id)).size, LEARNING_CATALOG.length);
  assert.ok(LESSONS.every((lesson) => LEARNING_CATALOG.includes(lesson)));
  assert.equal(LESSONS.some((lesson) => lesson.id === 'focused-handoff'), false);
});

test('scoped wording preserves existing first-note and phrase completion evidence', () => {
  let state = blankLearnState();
  for (const id of ['first-note', 'record-loop']) {
    const legacy = LESSONS.find((lesson) => lesson.id === id)!;
    const focused = INSTRUMENT_LESSONS.find((lesson) => lesson.id === id)!;
    assert.deepEqual(focused.steps.map((step) => step.action), legacy.steps.map((step) => step.action));
    state = evolve(state, { type: 'begin', id }, ...legacy.steps.map((step) => report(step.action)));
  }
  const restored = reload(state);
  assert.deepEqual(restored, state);
  for (const id of ['first-note', 'record-loop']) {
    assert.deepEqual(restored.runs[id].learned, [true, true]);
    const replay = evolve(restored, { type: 'begin', id, replay: true });
    assert.deepEqual(replay.runs[id].marks, [null, null]);
    assert.deepEqual(replay.runs[id].learned, [true, true]);
  }
});

test('completing focused handoff leaves a paused legacy recording lesson intact', () => {
  const legacy = evolve(blankLearnState(),
    { type: 'begin', id: 'timeline-record', path: 'takes' },
    report('timeline-recorded'),
    { type: 'pause' });
  const oldRun = structuredClone(legacy.runs['timeline-record']);
  const savedBeforeFocus = reload(legacy);
  assert.equal(savedBeforeFocus.path, 'takes');
  assert.deepEqual(savedBeforeFocus.runs['timeline-record'], oldRun);

  const focused = evolve(savedBeforeFocus,
    { type: 'begin', id: 'focused-handoff' },
    report('project-saved'), report('wav-exported'), report('midi-exported'), report('project-exported'));
  const restored = reload(focused);
  assert.deepEqual(restored.runs['timeline-record'], oldRun);
  assert.deepEqual(restored.runs['focused-handoff'].learned, [true, true, true, true]);
  const resumed = evolve(restored,
    { type: 'begin', id: 'timeline-record', path: 'takes' },
    report('timeline-auditioned'));
  assert.deepEqual(resumed.runs['timeline-record'].marks, ['practiced', 'practiced']);
  assert.deepEqual(resumed.runs['focused-handoff'], restored.runs['focused-handoff']);
});

test('legacy practice and reload retain a partially completed focused handoff', () => {
  const focused = evolve(blankLearnState(),
    { type: 'begin', id: 'focused-handoff' },
    report('project-saved'), report('wav-exported'),
    { type: 'pause' });
  const legacy = evolve(reload(focused),
    { type: 'begin', id: 'timeline-record', path: 'takes' },
    report('timeline-recorded'));
  const restored = reload(legacy);
  assert.equal(restored.active, 'timeline-record');
  assert.equal(restored.path, 'takes');
  assert.deepEqual(restored.runs['focused-handoff'], focused.runs['focused-handoff']);
  assert.equal(INSTRUMENT_LESSONS.some((lesson) => lesson.id === restored.active), false);

  const resumed = evolve(restored, { type: 'begin', id: 'focused-handoff' });
  assert.equal(resumed.runs['focused-handoff'].position, 2);
  assert.deepEqual(resumed.runs['focused-handoff'].marks, ['practiced', 'practiced', null, null]);
  assert.deepEqual(resumed.runs['timeline-record'], restored.runs['timeline-record']);
  assert.equal(resumed.path, undefined);
});

test('focused handoff needs its own successful actions and preserves credit through skip and replay', () => {
  const previous = evolve(blankLearnState(),
    { type: 'begin', id: 'save-project' },
    report('project-saved'), report('project-exported'));
  let state = evolve(previous, { type: 'begin', id: 'focused-handoff' });
  assert.deepEqual(state.runs['focused-handoff'].learned, [false, false, false, false]);
  assert.equal(evolve(state, report('project-exported'), report('midi-exported')), state);
  state = evolve(state, report('project-saved'));
  assert.equal(evolve(state, report('wav-started'), report('wav-requested'), report('project-saved')), state);
  state = evolve(state, report('wav-exported'), { type: 'skip' }, report('project-exported'));
  assert.deepEqual(state.runs['focused-handoff'].marks, ['practiced', 'practiced', 'skipped', 'practiced']);
  assert.deepEqual(state.runs['focused-handoff'].learned, [true, true, false, true]);
  assert.deepEqual(state.runs['save-project'], previous.runs['save-project']);

  const replay = evolve(reload(state), { type: 'begin', id: 'focused-handoff', replay: true });
  assert.deepEqual(replay.runs['focused-handoff'].marks, [null, null, null, null]);
  assert.deepEqual(replay.runs['focused-handoff'].learned, [true, true, false, true]);
  const completed = evolve(replay,
    report('project-saved'), report('wav-exported'), report('midi-exported'), report('project-exported'));
  assert.deepEqual(completed.runs['focused-handoff'].learned, [true, true, true, true]);
  assert.deepEqual(completed.runs['save-project'], previous.runs['save-project']);
});
