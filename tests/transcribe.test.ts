import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeMelody, melodyPreview } from '../src/composer/transcribe';
import { parsePhrase } from '../src/loop/phrase';
function line(rate: number, tones: [number, number, number, number][]) {
  const pcm = new Float32Array(Math.ceil(2 * rate));
  for (const [pitch, start, end, amp] of tones) {
    const hz = 440 * 2 ** ((pitch - 69) / 12);
    for (let i = Math.round(start * rate); i < Math.round(end * rate); i++) {
      const t = i / rate - start,
        phase = 2 * Math.PI * hz * t;
      // A decaying instrument fundamental plus harmonics and gently changing envelope.
      pcm[i] =
        amp *
        Math.min(1, t / 0.006, (end - i / rate) / 0.01) *
        Math.exp(-t * 0.7) *
        (Math.sin(phase) + 0.28 * Math.sin(phase * 2) + 0.12 * Math.sin(phase * 3));
    }
  }
  return pcm;
}
test('clean single-note instruments retain pitch, timing, rests, repeated notes and relative dynamics', async () => {
  const source: [number, number, number, number][] = [
    [48, 0.09, 0.39, 0.13],
    [55, 0.51, 0.81, 0.45],
    [55, 0.9, 1.16, 0.18],
    [76, 1.32, 1.76, 0.27],
  ];
  for (const rate of [8000, 11025, 16000]) {
    const r = analyzeMelody(line(rate, source), rate, 120, 1);
    assert.deepEqual(
      r.notes.map((n) => n.note),
      source.map((n) => n[0]),
    );
    parsePhrase(r.phrase);
    assert.ok(r.notes[1].velocity > r.notes[0].velocity);
    assert.ok(r.confidence > 0.8);
    r.notes.forEach((n, i) => {
      assert.ok(Math.abs(n.start - source[i][1]) < 0.045);
      assert.ok(Math.abs(n.end - source[i][2]) < 0.045);
    });
    const preview = melodyPreview(r);
    assert.equal(preview.size, 44 + 2 * 11025 * 4);
  }
});
test('silence produces actionable feedback and analysis respects an excerpt boundary', () => {
  assert.throws(() => analyzeMelody(new Float32Array(12000), 12000, 120, 1), /No stable melody/);
  const r = analyzeMelody(
    line(11025, [
      [64, 0.2, 0.6, 0.3],
      [72, 1.6, 1.9, 0.4],
    ]),
    11025,
    240,
    1,
  );
  assert.deepEqual(
    r.notes.map((n) => n.note),
    [64],
  );
  assert.equal(r.seconds, 1);
});
