import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grooveAttacks, readGrooveAttacks } from '../src/loop/audioGroove';
import { encodeWav } from '../src/audio/wav';
import { extractGroove } from '../src/loop/groove';
test('WAV drum accents survive stereo cancellation and retain swung offbeats and leading silence', async () => {
  const rate = 16000,
    pcm = new Int16Array(rate * 2 * 2);
  for (const [time, amplitude] of [
    [0.1, 1],
    [0.39, 0.4],
    [0.6, 0.8],
    [0.89, 0.3],
  ]) {
    for (let s = 0; s < 320; s++) {
      const i = (Math.round(time * rate) + s) * 2,
        value = Math.round(22000 * amplitude * Math.exp(-s / 60) * Math.cos(s * 0.3));
      pcm[i] = value;
      pcm[i + 1] = -value;
    }
  }
  const hits = await readGrooveAttacks(encodeWav([pcm.buffer], rate));
  assert.equal(hits.length, 4);
  for (let i = 0; i < 4; i++)
    assert.ok(Math.abs(hits[i].second - [0.1, 0.39, 0.6, 0.89][i]) < 0.006);
  const groove = extractGroove(
    'Pocket',
    hits.map((h) => ({ start: (h.second - hits[0].second) * 2, velocity: h.level })),
    2,
    1,
  );
  assert.ok(Math.abs(groove.steps[1]!.offset - 0.16) < 0.02);
  assert.ok(groove.steps[1]!.velocity < groove.steps[0]!.velocity * 0.5);
  assert.deepEqual(grooveAttacks(Array(100).fill(0), 0.005), []);
});
