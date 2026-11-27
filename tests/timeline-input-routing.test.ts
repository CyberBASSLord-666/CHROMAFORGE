import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTimeline, newTimelineTrack, type TimelineAsset } from '../src/timeline/model';
import { inputLanes, placeInputGroup, routingProblem } from '../src/timeline/inputRouting';
const asset = (ch: number): TimelineAsset => ({
  id: ch.toString(16).padStart(64, '0'),
  name: 'Source ' + ch,
  frames: 8000,
  sampleRate: 8000,
  duration: 1,
  channels: 1,
  bytes: 16044,
});
test('routing never invents channels, pairs an odd final channel as mono and accepts distinct destinations', () => {
  assert.deepEqual(
    inputLanes(5, 'pairs').map((l) => l.channels),
    [[0, 1], [2, 3], [4]],
  );
  assert.equal(inputLanes(32, 'mono').length, 8);
  const track = newTimelineTrack('Voice');
  assert.match(routingProblem([{ target: track.id }, { target: track.id }], [track]), /different/);
  assert.equal(routingProblem([{ target: track.id }, { target: null }], [track]), '');
  assert.match(routingProblem([], []), /Arm/);
});
test('aligned capture atomically adds to chosen and new tracks, rejects invalid destinations, and tolerates receipt retries', () => {
  const track = newTimelineTrack('Voice');
  const initial = { ...emptyTimeline(), tracks: [track] };
  const items = [
    { target: track.id, label: 'Input 1', asset: asset(1) },
    { target: null, label: 'Input 2', asset: asset(2) },
  ];
  const result = placeInputGroup(initial, items, 3, 'writer');
  assert.equal(initial.tracks.length, 1);
  assert.equal(initial.tracks[0].takes.length, 0);
  assert.deepEqual(
    result.tracks.map((t) => t.name),
    ['Voice', 'Input 2'],
  );
  assert.deepEqual(
    result.tracks.map((t) => [
      t.takes[0].startBeat,
      t.sections[0].startBeat,
      t.sections[0].endBeat,
    ]),
    [
      [3, 3, 5],
      [3, 3, 5],
    ],
  );
  assert.equal(placeInputGroup(result, items, 3, 'writer'), result);
  assert.throws(
    () => placeInputGroup(initial, [items[0], { ...items[1], target: 'missing' }], 3, 'other'),
    /unavailable/,
  );
  assert.throws(
    () =>
      placeInputGroup(
        initial,
        [items[0], { ...items[1], asset: { ...items[1].asset, frames: 8010 } }],
        3,
        'other',
      ),
    /aligned|sample/,
  );
  assert.equal(initial.assets.length, 0);
});
