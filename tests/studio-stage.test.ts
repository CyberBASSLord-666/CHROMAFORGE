import test from 'node:test';
import assert from 'node:assert/strict';
import { StudioStageFrames } from '../src/studio/stageFrames';
import { demoStudio } from '../src/studio/model';
const voice = (note: number, velocity = 0.8, level = 0.7) => ({ note, velocity, level });
test('studio light frames wait for the audible clock; a real rendered release and clear remove previous notes', () => {
  const state = demoStudio(),
    queue = new StudioStageFrames(),
    track = state.tracks[0];
  track.gain = 1;
  state.masterGain = 1;
  queue.push(track.id, { time: 2, voices: [voice(64)] });
  queue.push(track.id, { time: 2.1, voices: [voice(64, 0.8, 0.32)] });
  queue.push(track.id, { time: 2.18, voices: [] });
  assert.deepEqual(queue.frame(1.999, state), []);
  assert.deepEqual(queue.frame(2.05, state), [voice(64)]);
  assert.deepEqual(queue.frame(2.12, state), [voice(64, 0.8, 0.32)]);
  assert.deepEqual(queue.frame(2.19, state), []);
  queue.push(track.id, { time: 6, voices: [voice(71)] });
  queue.clear();
  assert.deepEqual(queue.frame(6.1, state), []);
});
test('mix mute, solo, removed tracks and stale snapshots are respected while disconnected channel queues are bounded', () => {
  const state = demoStudio(),
    queue = new StudioStageFrames(),
    [a, b] = state.tracks;
  for (const k of state.tracks) k.gain = 1;
  state.masterGain = 0.5;
  queue.push(a.id, { time: 3, voices: [voice(50)] });
  queue.push(b.id, { time: 3, voices: [voice(66)] });
  b.solo = true;
  assert.deepEqual(queue.frame(3, state), [voice(66, 0.8, 0.35)]);
  b.mute = true;
  assert.deepEqual(queue.frame(3, state), []);
  b.solo = false;
  assert.deepEqual(queue.frame(3, state), [voice(50, 0.8, 0.35)]);
  assert.deepEqual(queue.frame(3.41, state), []);
  for (let i = 0; i < 100; i++)
    queue.push(a.id, { time: i + 4, voices: Array(70).fill(voice(52)) });
  assert.deepEqual(queue.frame(4, state), []);
  assert.equal(queue.frame(103, state).length, 8);
  queue.remove(a.id);
  assert.deepEqual(queue.frame(103, state), []);
});
test('drum lights use sampled PCM, actual onset and the time a hit is choked by the next drum', () => {
  const state = demoStudio(),
    queue = new StudioStageFrames(),
    k = state.tracks[0];
  state.masterGain = 1;
  k.gain = 1;
  const pcm = new Float32Array(480).fill(0.6);
  pcm.fill(0.1, 240);
  const buffer = { duration: 1, getChannelData: () => pcm } as unknown as AudioBuffer;
  const hit = { start: 5, end: 6 };
  queue.drum(k.id, 46, 0.8, hit, buffer);
  assert.deepEqual(queue.frame(4.99, state), []);
  assert.ok(Math.abs(queue.frame(5.15, state)[0].level - 0.48) < 1e-6);
  assert.ok(Math.abs(queue.frame(5.55, state)[0].level - 0.08) < 1e-6);
  hit.end = 5.6;
  assert.deepEqual(queue.frame(5.61, state), []);
});

test('the final Studio track reaches the Stage at full session capacity and follows solo and mute', () => {
  const state = demoStudio();
  const template = state.tracks[0];
  state.masterGain = 1;
  state.tracks = Array.from({ length: 32 }, (_, i) => ({
    ...template, id: 'channel-' + i, gain: 1, solo: i === 31, mute: false,
  }));
  const stage = new StudioStageFrames();
  state.tracks.forEach((track, i) => stage.push(track.id, { time: 0.2, voices: [voice(32 + i)] }));
  assert.deepEqual(stage.frame(0.21, state), [voice(63)]);
  state.tracks[31].mute = true;
  assert.deepEqual(stage.frame(0.22, state), []);
  state.tracks[31].solo = false;
  assert.equal(stage.frame(0.23, state).length, 16);
});
