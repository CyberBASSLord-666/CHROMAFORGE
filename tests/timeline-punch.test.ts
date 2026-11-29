import assert from 'node:assert/strict';
import test from 'node:test';
import { beatToSeconds, emptyTimeline, parseTimeline } from '../src/timeline/model';
import { parsePunchRange, PunchWindow } from '../src/timeline/punch';

test('punch cuts the same source frames on all lanes across chunks and a tempo change', () => {
  const tempo = [{ beat: 0, bpm: 120 }, { beat: 1, bpm: 60 }];
  const window = new PunchWindow({ startBeat: 0.7, endBeat: 1.3 }, 0.25, beat => beatToSeconds(beat, tempo), 1000);
  assert.equal(window.skipFrames, 225);
  assert.equal(window.takeFrames, 450);
  const samples: number[][] = [[], []];
  let index = 0;
  for (const length of [127, 212, 1, 80, 96, 320, 128]) {
    const left = Float32Array.from({ length }, (_, k) => k + index);
    const result = window.read([left, left.map(n => -n)]);
    result?.forEach((ch, i) => samples[i].push(...ch));
    index += length;
  }
  assert.deepEqual(samples[0], Array.from({ length: 450 }, (_, k) => k + 225));
  assert.deepEqual(samples[1], samples[0].map(n => -n));
});
test('late punch-in preserves the actual start and validates empty and out-of-range requests', () => {
  const window = new PunchWindow({ startBeat: 1, endBeat: 2 }, 1.2, n => n * 0.5, 44100);
  assert.equal(window.startBeat, 1.2);
  assert.equal(window.skipFrames, 0);
  assert.equal(window.takeFrames, 17640);
  assert.throws(() => new PunchWindow({ startBeat: 1, endBeat: 2 }, 2, n => n, 44100), /passed/);
  for (const value of [null, { startBeat: NaN, endBeat: 3 }, { startBeat: 1, endBeat: 1 },
    { startBeat: -1, endBeat: 3 }, { startBeat: 1, endBeat: 65 }]) {
    assert.throws(() => parsePunchRange(value, 64));
  }
  const timeline = emptyTimeline();
  assert.deepEqual(parseTimeline({ ...timeline, punch: { startBeat: 1, endBeat: 5 } }).punch, { startBeat: 1, endBeat: 5 });
  assert.equal(parseTimeline(timeline).punch, undefined);
});
