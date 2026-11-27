import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeSliceKit,
  parseSampleSlices,
  transientSlices,
  equalSlices,
  sliceBounds,
} from '../src/studio/sampleSlices';
test('sample slices, source trimming and editable offsets round-trip strictly', () => {
  const kit = makeSliceKit(equalSlices(4));
  assert.deepEqual(parseSampleSlices(JSON.parse(JSON.stringify(kit))), kit);
  assert.equal(kit.steps.filter(Boolean).length, 4);
  assert.deepEqual(
    sliceBounds({ trimStart: 0.2, trimEnd: 0.8 }, kit, 1).map((v) => +v.toFixed(3)),
    [0.35, 0.5],
  );
  for (const invalid of [
    { ...kit, starts: [0, 0.5, 0.5] },
    { ...kit, starts: [0, 1] },
    { ...kit, starts: [0.1, 0.5] },
    { ...kit, starts: [0] },
    { ...kit, steps: [null] },
    { ...kit, steps: [{ pad: 1.5, velocity: 12 }, ...kit.steps.slice(1)] },
    { ...kit, steps: [{ pad: 4, velocity: 12 }, ...kit.steps.slice(1)] },
    { ...kit, steps: [{ pad: 0, velocity: 128 }, ...kit.steps.slice(1)] },
  ])
    assert.throws(() => parseSampleSlices(invalid));
});
test('transient selection ranks attacks, ignores quiet noise and respects minimum spacing', () => {
  const env = Array.from({ length: 200 }, (_, i) => 0.006 + 0.002 * Math.sin(i));
  for (const [at, gain] of [
    [0, 0.9],
    [39, 0.8],
    [41, 0.6],
    [104, 0.55],
    [159, 0.7],
  ])
    for (let j = 0; j < 7; j++) env[at + j] = Math.max(env[at + j], gain * (1 - j / 7));
  assert.deepEqual(transientSlices(env, 1, 4), [0, 39 / 200, 104 / 200, 159 / 200]);
  assert.deepEqual(transientSlices(Array(200).fill(0.15), 1, 8), [0]);
});
