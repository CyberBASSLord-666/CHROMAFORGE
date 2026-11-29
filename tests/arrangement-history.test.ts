import test from 'node:test';
import assert from 'node:assert/strict';
import { ArrangementHistory } from '../src/studio/arrangementHistory';
import { emptyStudio } from '../src/studio/model';
import { editsBeside, songEditPoints } from '../src/studio/editPoints';
import { emptyTimeline } from '../src/timeline/model';

function fixture() {
  const studio = emptyStudio(),
    timeline = emptyTimeline(120);
  const history = new ArrangementHistory(studio, timeline);
  const changed = {
    studio: { ...studio, masterGain: 0.73 },
    timeline: { ...timeline, lengthBeats: 12 },
  };
  return { history, studio, timeline, changed };
}

test('a song edit updates both documents in one publication and moves from either workspace', () => {
  const { history, studio, timeline, changed } = fixture();
  let calls = 0;
  const unsubscribe = history.subscribe(() => calls++);
  history.setSong({ studio, timeline }, changed);
  assert.equal(calls, 1);
  assert.equal(history.target('timeline', 'undo'), 'song');
  assert.equal(history.move('timeline', 'undo', 120)?.song, true);
  assert.equal(history.getSnapshot().studio, studio);
  assert.equal(history.getSnapshot().timeline, timeline);
  assert.equal(history.target('studio', 'redo'), 'song');
  assert.equal(history.move('studio', 'redo', 120)?.song, true);
  assert.equal(history.getSnapshot().timeline, changed.timeline);
  assert.equal(history.getSnapshot().studio, changed.studio);
  assert.equal(calls, 3);
  unsubscribe();
});

test('new local edits protect the other half of the song and independent history remains available', () => {
  const { history, studio, timeline, changed } = fixture();
  history.setSong({ studio, timeline }, changed);
  const later = { ...changed.timeline, lengthBeats: 16 };
  history.setTimeline(later);
  assert.equal(history.target('studio', 'undo'), undefined);
  assert.equal(history.target('song', 'undo'), undefined);
  assert.equal(history.move('studio', 'undo', 120), undefined);
  history.move('timeline', 'undo', 120);
  history.move('song', 'undo', 120);
  assert.equal(history.getSnapshot().timeline, timeline);
  // Branching here also invalidates the later audio edit, which depends on the discarded song edit.
  history.setStudio({ ...studio, masterGain: 0.6 });
  assert.equal(history.target('timeline', 'redo'), undefined);
  assert.equal(history.target('song', 'redo'), undefined);
  assert.equal(history.getSnapshot().timeline, timeline);
});

test('independent Studio and Timeline edits can still be undone separately, including imported tempo', () => {
  const { history, studio, timeline, changed } = fixture();
  history.setStudio(changed.studio, { before: 120, after: 90 });
  history.setTimeline(changed.timeline);
  assert.equal(history.move('studio', 'undo', 90)?.tempo, 120);
  assert.equal(history.getSnapshot().timeline, changed.timeline);
  history.move('timeline', 'undo', 120);
  assert.equal(history.getSnapshot().timeline, timeline);
  history.setTimeline({ ...timeline, lengthBeats: 4 });
  assert.equal(history.move('studio', 'redo', 120)?.tempo, 90);
  assert.equal(history.getSnapshot().studio, changed.studio);
  history.restore(studio, timeline);
  assert.equal(history.target('timeline', 'undo'), undefined);
  assert.equal(history.target('studio', 'undo'), undefined);
  assert.throws(() => history.setSong(changed, { studio, timeline }), /changed/);
});

test('rapid fader changes still coalesce; a joint history checkpoint never combines with them', () => {
  const { history, studio, timeline, changed } = fixture();
  history.setStudio({ ...studio, masterGain: 0.8 });
  history.setStudio({ ...studio, masterGain: 0.5 });
  history.move('studio', 'undo', 120);
  assert.equal(history.getSnapshot().studio, studio);
  history.setSong({ studio, timeline }, changed);
  for (let i = 0; i < 40; i++) history.setTimeline({ ...changed.timeline, lengthBeats: 16 + i });
  for (let i = 0; i < 32; i++) assert.equal(history.move('timeline', 'undo', 120)?.song, false);
  assert.equal(history.target('song', 'undo'), undefined);
  assert.equal(history.getSnapshot().studio, changed.studio);
});

test('navigation visits actual mixed-lane edges and locators once, including fractional and coincident edits', () => {
  const points = songEditPoints(
    [
      {
        id: 'studio/a',
        name: 'MIDI',
        kind: 'synth',
        mute: false,
        regions: [{ id: 'n', name: 'Lead', start: 1.25, length: 2.75 }],
      },
      {
        id: 'audio/b',
        name: 'Audio',
        kind: 'audio',
        mute: true,
        regions: [{ id: 'a', name: 'Take', start: 4.0000000001, length: 4 }],
      },
    ],
    [{ id: 'mark', name: 'Chorus', beat: 4 }],
  );
  assert.deepEqual(
    points.map((p) => p.beat),
    [1.25, 4, 8],
  );
  assert.deepEqual(points[1], { beat: 4, label: 'Chorus', count: 3 });
  assert.deepEqual(editsBeside(points, 4), { previous: points[0], next: points[2] });
  assert.deepEqual(editsBeside(points, 0), { previous: undefined, next: points[0] });
  assert.deepEqual(editsBeside(points, 9), { previous: points[2], next: undefined });
  assert.deepEqual(editsBeside([], 4), { previous: undefined, next: undefined });
});
