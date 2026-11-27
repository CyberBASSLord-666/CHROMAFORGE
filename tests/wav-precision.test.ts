import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeWav, pcm24Code, wavFrameBytes, writePcm24 } from '../src/audio/wav';

test('packed stereo PCM24 covers signed rails, half steps and one-code changes', async () => {
  const values = [
    -2,
    -1,
    -1 + 1 / 8388608,
    -1.5 / 8388608,
    -1 / 8388608,
    0,
    1 / 8388608,
    1.5 / 8388608,
    1,
    2,
  ];
  const expected = [-8388608, -8388608, -8388607, -1, -1, 0, 1, 2, 8388607, 8388607];
  const pcm = new Uint8Array(3 * values.length);
  values.forEach((value, i) => {
    assert.equal(pcm24Code(value), expected[i]);
    writePcm24(pcm, i * 3, value);
  });
  // Split at a non-frame boundary: WAV validation uses the total payload length.
  const wav = encodeWav([pcm.slice(0, 7).buffer, new Blob([pcm.slice(7)])], 96000, 'pcm24');
  const bytes = Buffer.from(await wav.arrayBuffer());
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
  assert.equal(bytes.readUInt16LE(20), 1);
  assert.equal(bytes.readUInt16LE(22), 2);
  assert.equal(bytes.readUInt32LE(28), 96000 * 6);
  assert.equal(bytes.readUInt16LE(32), 6);
  assert.equal(bytes.readUInt16LE(34), 24);
  assert.equal(bytes.readUInt32LE(40), pcm.byteLength);
  assert.deepEqual(
    expected.map((_, i) => bytes.readIntLE(44 + 3 * i, 3)),
    expected,
  );
  assert.deepEqual([...bytes.subarray(44, 47)], [0, 0, 128]);
  assert.deepEqual([...bytes.subarray(-3)], [255, 255, 127]);
  assert.throws(() => encodeWav([new ArrayBuffer(4)], 48000, 'pcm24'), /incomplete frame/);
  assert.deepEqual([wavFrameBytes('pcm16'), wavFrameBytes('pcm24'), wavFrameBytes('float32')], [4, 6, 8]);
});
