import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { encodeWav, type WavPrecision } from '../src/audio/wav';

test('Studio exporter writes packed 24-bit signed samples, floats and PCM16 in bounded transferable blocks across a partial leading quantum', async () => {
  const code = await readFile(
    new URL('../src/studio/bounce-processor.js', import.meta.url),
    'utf8',
  );
  const preRoll = 65539,
    after = 65541,
    frames = preRoll + after;
  const values = [
    -1.25,
    -1,
    -8388607 / 8388608,
    -0.5,
    -1 / 8388608,
    0,
    0.5 / 8388608,
    1 / 8388608,
    0.25,
    0.9999999,
    1,
    1.75,
  ];
  for (const format of ['pcm16', 'pcm24', 'float32'] as const) {
    const messages: (ArrayBuffer | string)[] = [];
    let Ctor: any;
    runInNewContext(code, {
      AudioWorkletProcessor: class {
        port = { postMessage: (b: ArrayBuffer | string) => messages.push(b) };
      },
      registerProcessor: (_: string, x: unknown) => {
        Ctor = x;
      },
      Float32Array,
      Int16Array,
      Uint8Array,
    });
    const writer = new Ctor({ processorOptions: { frames, skipFrames: preRoll, format } });
    let at = 0;
    while (at < frames) {
      const n = Math.min(128, frames - at),
        l = Float32Array.from({ length: n }, (_, i) => values[(at + i) % values.length]),
        r = Float32Array.from({ length: n }, (_, i) => values[(at + i + 4) % values.length]);
      const alive = writer.process([[l, r]], [[new Float32Array(128)]]);
      at += n;
      if (at < preRoll) assert.equal(messages.length, 0);
      assert.equal(alive, at !== frames);
    }
    assert.equal(messages.pop(), 'done');
    const blocks = messages as ArrayBuffer[],
      size = format === 'pcm16' ? 2 : format === 'pcm24' ? 3 : 4;
    assert.deepEqual(
      blocks.map((b) => b.byteLength),
      [32768, 32768, 5].map((n) => n * size * 2),
    );
    const bytes = Buffer.from(await encodeWav(blocks, 44100, format as WavPrecision).arrayBuffer());
    const data = bytes.indexOf('data', 36) + 8;
    for (let i = 0; i < after; i++)
      for (let ch = 0; ch < 2; ch++) {
        const n = Math.fround(values[(i + preRoll + 4 * ch) % values.length]),
          offset = data + (2 * i + ch) * size;
        if (format === 'float32') assert.equal(bytes.readFloatLE(offset), n);
        else {
          const max = 2 ** (8 * size - 1);
          assert.equal(
            bytes.readIntLE(offset, size),
            Math.max(-max, Math.min(max - 1, Math.round(n * max))) || 0,
          );
        }
      }
  }
});
