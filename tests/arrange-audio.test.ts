import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addTimelineTake,
  addTimelineTrack,
  beatToSeconds,
  changeWarpMarker,
  emptyTimeline,
  parseTimeline,
  secondsToBeat,
  sourceAtBeat,
} from '../src/timeline/model';
import { linkTracks, resolvePass } from '../src/timeline/linkedComp';
import { audioOnSongGrid, placeAudioSection, songOnAudioGrid } from '../src/studio/arrangeAudio';
import { emptyStudio } from '../src/studio/model';

function asset(name: string) {
  return {
    id: (name === 'close' ? '1' : '2').repeat(64),
    name,
    frames: 16000,
    channels: 1 as const,
    sampleRate: 8000,
    duration: 2,
    bytes: 32044,
  };
}
const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' != ' + expected);

test('moving a warped comp preserves real time through tempo changes, source media and independent split sections', () => {
  let timeline = {
    ...emptyTimeline(120),
    tempo: [
      { beat: 0, bpm: 120 },
      { beat: 2, bpm: 90 },
      { beat: 8, bpm: 75 },
    ],
  };
  timeline = addTimelineTake(timeline, null, asset('close'), 0);
  const id = timeline.tracks[0].id,
    original = timeline.tracks[0].takes[0];
  timeline = changeWarpMarker(timeline, id, original.id, null, { beat: 1, second: 0.3 });
  const src = timeline.tracks[0].takes[0],
    c = timeline.tracks[0].sections[0];
  const toTime = (b: number) => beatToSeconds(b, timeline.tempo),
    toBeat = (s: number) => secondsToBeat(s, timeline.tempo);
  const start = 7,
    end = toBeat(toTime(start) + toTime(c.endBeat) - toTime(c.startBeat));
  const moved = placeAudioSection(timeline, id, c, start, end, false).timeline;
  assert.equal(moved.assets.length, 1);
  const placed = moved.tracks[0].takes.at(-1)!;
  for (let ms = 0; ms < 2000; ms += 37)
    close(
      sourceAtBeat(placed, toBeat(toTime(start) + ms / 1000)),
      sourceAtBeat(src, toBeat(ms / 1000)),
    );
  assert.deepEqual(timeline.tracks[0].takes, [src]);
  const movedSection = moved.tracks[0].sections[0];
  assert.throws(() => placeAudioSection(moved, id, movedSection, start, end, true), /occupies/);
  assert.throws(
    () => placeAudioSection(moved, id, movedSection, start, end + 2, false),
    /end of the source/,
  );
  const trimmed = placeAudioSection(moved, id, movedSection, start, start + 0.5, false).timeline;
  assert.equal(trimmed.tracks[0].takes.length, 2);
  const reset = placeAudioSection(
    trimmed,
    id,
    trimmed.tracks[0].sections[0],
    start,
    end,
    false,
  ).timeline;
  assert.deepEqual(reset.tracks[0].sections, moved.tracks[0].sections);
  const studio = emptyStudio();
  studio.conductor = {
    tempo: [
      { beat: 0, bpm: 160 },
      { beat: 1, bpm: 93 },
    ],
    meter: [],
  };
  for (const b of [0, 0.5, 1.2, 3.9, 8, 49.2])
    close(songOnAudioGrid(studio, moved, 120, audioOnSongGrid(studio, moved, 120, b)), b);
});
test('duplicating a linked audio pass shares the assets and pairs the new take references for future edits', () => {
  let t = addTimelineTrack(addTimelineTrack(emptyTimeline(), 'Left'), 'Right');
  const ids = t.tracks.map((track) => track.id);
  t = addTimelineTake(t, ids[0], asset('close'), 0, 'input-take-abc-0');
  t = addTimelineTake(t, ids[1], asset('room'), 0, 'input-take-abc-1');
  t = linkTracks(t, ids, 'Stereo pair');
  const copy = placeAudioSection(t, ids[0], t.tracks[0].sections[0], 4, 8, true).timeline;
  assert.deepEqual(parseTimeline(copy), copy);
  assert.equal(copy.assets.length, 2);
  for (const track of copy.tracks) {
    assert.deepEqual(
      track.sections.map((c) => [c.startBeat, c.endBeat]),
      [
        [0, 4],
        [4, 8],
      ],
    );
    assert.equal(track.takes.length, 2);
  }
  const members = resolvePass(
    copy,
    copy.compGroups![0],
    ids[0],
    copy.tracks[0].sections[1].takeId,
  ).members;
  assert.deepEqual(
    members.map((m) => m.take?.id),
    copy.tracks.map((track) => track.sections[1].takeId),
  );
});
