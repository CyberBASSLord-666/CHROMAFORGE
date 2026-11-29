import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyPhrase, type TimedEvent } from '../src/loop/phrase';
import { FACTORY_PRESETS } from '../src/model/presets';
import { emptyStudio, newTrack, type StudioState } from '../src/studio/model';
import { parseProject, makeProject } from '../src/model/project';
import { defaultMidiSettings } from '../src/midi/settings';
import { joinMidiRange } from '../src/studio/consolidateMidi';
import { ArrangementHistory } from '../src/studio/arrangementHistory';
import { emptyTimeline } from '../src/timeline/model';

const expression: TimedEvent[] = [
  { beat: 0.5, event: { type: 'bend', source: 'Korg', value: 0.27 } },
  { beat: 0.55, event: { type: 'noteOn', source: 'Korg', note: 71, velocity: 0.863, id: 'lead' } },
  {
    beat: 0.625,
    event: {
      type: 'noteExpression',
      source: 'Korg',
      note: 71,
      id: 'lead',
      dimension: 'slide',
      value: 0.6123,
    },
  },
  { beat: 0.6875, event: { type: 'sustain', source: 'Korg', value: 1 } },
  { beat: 1.45, event: { type: 'noteOff', source: 'Korg', note: 71, id: 'lead' } },
  {
    beat: 1.625,
    event: {
      type: 'noteExpression',
      source: 'Korg',
      note: 71,
      id: 'lead',
      dimension: 'pressure',
      value: 0.43,
    },
  },
  { beat: 1.875, event: { type: 'sustain', source: 'Korg', value: 0 } },
  { beat: 2, event: { type: 'bend', source: 'Korg', value: 0 } },
];
function setup(): StudioState {
  const s = emptyStudio();
  s.scenes = [
    { id: 'a', name: 'Opening', bars: 1 },
    { id: 'b', name: 'Answer', bars: 1 },
  ];
  s.arrangement = [
    { id: 'r1', sceneId: 'a', repeats: 1 },
    { id: 'r2', sceneId: 'b', repeats: 2 },
  ];
  s.tracks = ['Keys', 'Reed'].map((name, index) => {
    const t = newTrack('synth', name, FACTORY_PRESETS[index]);
    const phrase = {
      ...emptyPhrase(),
      bars: 1 as const,
      layers: [{ id: 'performed layer', events: expression }],
    };
    t.clips.a = { kind: 'synth', phrase };
    t.clips.b = { kind: 'synth', phrase };
    return t;
  });
  return s;
}
test('join preserves unquantized notes, post-release MPE and pedal picks, all previous Session sources, outside offsets and shared one-step Studio history', () => {
  const s = setup(),
    before = JSON.stringify(s),
    ids = s.tracks.map((t) => 'studio/' + t.id);
  const { next, scene, targets } = joinMidiRange(s, 120, { start: 0.25, end: 7.75 }, ids);
  assert.equal(JSON.stringify(s), before);
  assert.equal(targets.length, 2);
  assert.equal(scene.bars, 2);
  for (const t of next.tracks) {
    assert.ok(t.clips.a && t.clips.b);
    assert.deepEqual(
      t.regions!.map((r) => [r.startBeat, r.lengthBeats]),
      [
        [0, 0.25],
        [0.25, 7.5],
        [7.75, 0.25],
        [8, 4],
      ],
    );
    assert.equal(t.regions![2].offsetBeats, 3.75);
    const joined = t.clips[scene.id];
    assert.ok(joined.kind === 'synth');
    const events = joined.phrase.layers[0].events;
    assert.equal(events.length, expression.length * 2);
    const measured = events.map(({ beat, event }) => ({
      beat,
      event: { ...event, source: 'Korg' },
    }));
    const expected = [0, 4].flatMap((base) =>
      expression.map((row) => ({ ...row, beat: base + row.beat - 0.25 })),
    );
    assert.deepEqual(measured, expected);
    assert.equal(new Set(events.map((r) => r.event.source)).size, 2);
    const attack = events[1].event,
      expressionAfterRelease = events[5].event;
    assert.ok(attack.type === 'noteOn' && expressionAfterRelease.type === 'noteExpression');
    assert.equal(attack.id, expressionAfterRelease.id);
  }
  const project = makeProject(
    'Joined phrases',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    next,
  );
  const reopened = parseProject(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(reopened.studio, next);
  const history = new ArrangementHistory(s, emptyTimeline());
  history.setStudio(next);
  assert.ok(history.move('studio', 'undo', 120));
  assert.equal(history.getSnapshot().studio, s);
  assert.ok(history.move('studio', 'redo', 120));
  assert.deepEqual(history.getSnapshot().studio, next);
});
test('an unsupported track in a multi-track join rejects the whole edit and preserves existing scene, interval and expression data', () => {
  const candidates = ['boundary', 'variation', 'automation', 'long', 'missing', 'frozen'] as const;
  for (const why of candidates) {
    const s = setup(),
      t = s.tracks[1],
      clip = t.clips.b;
    assert.ok(clip.kind === 'synth');
    // Isolate this source from the other scene and track.
    t.clips.b = structuredClone(clip);
    const source = t.clips.b.phrase.layers[0];
    if (why === 'variation') source.events[1].variation = { chance: 50, velocity: 0 };
    if (why === 'automation')
      source.events.push({
        beat: 3,
        event: { type: 'automation', target: 'cutoff', value: 0.5, source: 'Korg' },
      });
    if (why === 'frozen') Object.assign(t, { frozen: {} });
    const initial = JSON.stringify(s);
    const lanes = why === 'missing' ? ['audio/missing'] : s.tracks.map((k) => 'studio/' + k.id);
    const range =
      why === 'boundary'
        ? { start: 0, end: 5.7 }
        : why === 'long'
          ? { start: 0, end: 40 }
          : { start: 0, end: 8 };
    assert.throws(
      () => joinMidiRange(s, 120, range, lanes),
      {
        boundary: /sustain pedal/,
        variation: /variation/,
        automation: /automation/,
        long: /arrangement|32 beats/,
        missing: /only Studio/,
        frozen: /Unfreeze/,
      }[why],
    );
    assert.equal(JSON.stringify(s), initial);
  }
});
