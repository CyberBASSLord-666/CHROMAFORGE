import assert from 'node:assert/strict';
import test from 'node:test';
import { processTakeWav } from '../src/timeline/processTake';
import { readWavLayout } from '../src/audio/wavInfo';

function wave(frames: number[][], bits = 24, floating = false) {
  const channels = frames[0].length,
    stride = (channels * bits) / 8;
  const data = Buffer.alloc(44 + frames.length * stride + ((frames.length * stride) % 2));
  data.write('RIFF');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(floating ? 3 : 1, 20);
  data.writeUInt16LE(channels, 22);
  data.writeUInt32LE(44100, 24);
  data.writeUInt32LE(44100 * stride, 28);
  data.writeUInt16LE(stride, 32);
  data.writeUInt16LE(bits, 34);
  data.write('data', 36);
  data.writeUInt32LE(frames.length * stride, 40);
  frames.forEach((row, i) =>
    row.forEach((value, c) => {
      const pos = 44 + stride * i + (c * bits) / 8;
      if (floating) data.writeFloatLE(value, pos);
      else data.writeIntLE(value, pos, bits / 8);
    }),
  );
  return new Blob([Uint8Array.from(data)]);
}
async function values(blob: Blob) {
  const l = (await readWavLayout(blob))!;
  const b = Buffer.from(await blob.arrayBuffer()),
    result: number[][] = [];
  for (let i = 0; i < l.dataSize; i += l.blockAlign) {
    result.push(
      Array.from({ length: l.channels }, (_, c) =>
        l.format === 3
          ? b.readFloatLE(l.dataOffset + i + c * 4)
          : b.readIntLE(l.dataOffset + i + (c * l.bits) / 8, l.bits / 8),
      ),
    );
  }
  return result;
}
test('reverse and swap preserve 24-bit interleaved source frames across a processing block and leave both sides intact', async () => {
  const input = Array.from({ length: 32910 }, (_, i) => [i * 173 - 170000, -i * 109 + 80000]),
    source = wave(input);
  const actual = await values(await processTakeWav(source, 19, 32895, 'reverse'));
  assert.deepEqual(actual, [
    ...input.slice(0, 19),
    ...input.slice(19, 32895).reverse(),
    ...input.slice(32895),
  ]);
  assert.deepEqual(await values(await processTakeWav(source, 1, 2, 'swap')), [
    input[0],
    [input[1][1], input[1][0]],
    ...input.slice(2),
  ]);
});
test('shared stereo peak gain, channel-specific DC removal, fades and invert respect PCM precision', async () => {
  const source = wave(
    [
      [444, -222],
      [500, -250],
      [1000, -500],
      [1500, -750],
      [888, -777],
    ],
    16,
  );
  assert.deepEqual(
    (await values(await processTakeWav(source, 1, 4, 'normalize', -6.020599913279624)))[3],
    [16384, -8192],
  );
  assert.deepEqual(await values(await processTakeWav(source, 1, 4, 'dc')), [
    [444, -222],
    [-500, 250],
    [0, 0],
    [500, -250],
    [888, -777],
  ]);
  assert.deepEqual((await values(await processTakeWav(source, 1, 4, 'fadeIn'))).slice(1, 4), [
    [0, 0],
    [500, -250],
    [1500, -750],
  ]);
  assert.deepEqual((await values(await processTakeWav(source, 1, 4, 'fadeOut'))).slice(1, 4), [
    [500, -250],
    [500, -250],
    [0, 0],
  ]);
  assert.deepEqual(
    await values(await processTakeWav(wave([[-32768], [32767]], 16), 0, 2, 'invert')),
    [[32767], [-32767]],
  );
  assert.deepEqual(await values(await source), [
    [444, -222],
    [500, -250],
    [1000, -500],
    [1500, -750],
    [888, -777],
  ]);
});
test('float headroom, silence, invalid stereo mapping and out-of-range requests', async () => {
  const float = wave([[-2], [0.5], [1.75]], 32, true);
  assert.deepEqual(await values(await processTakeWav(float, 0, 3, 'invert')), [
    [2],
    [-0.5],
    [-1.75],
  ]);
  assert.deepEqual(await values(await processTakeWav(wave([[0], [0]], 32), 0, 2, 'normalize')), [
    [0],
    [0],
  ]);
  await assert.rejects(processTakeWav(float, 0, 3, 'swap'), /stereo/);
  await assert.rejects(processTakeWav(float, 0, 4, 'reverse'), /outside/);
  await assert.rejects(processTakeWav(float, 0, 3, 'normalize', Infinity), /peak/);
});
