import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import 'fake-indexeddb/auto';
import { encodeWav } from '../src/audio/wav';
import { encodeMicrophoneWav } from '../src/studio/microphone';
import { beginAudioAsset, openTimelineAudio } from '../src/timeline/assets';

const count = 65536,
  rate = 48000;
const guards = [1, -1, 1.25, -1.25, 0.5 / 32768, -0.5 / 32768, 1.5 / 32768, -1.5 / 32768, 0];
const guardCodes = [32767, -32768, 32767, -32768, 1, 0, 2, -1, 0],
  frames = count + guards.length;
const code = (index: number, ch: number) => (ch === 0 ? index - 32768 : 32767 - index);
const reference = (index: number, ch: number) =>
  index < count
    ? code(index, ch)
    : guardCodes[ch === 0 ? index - count : guards.length - 1 - (index - count)];
const input = Array.from({ length: 2 }, (_, ch) =>
  Float32Array.from({ length: frames }, (_, i) =>
    i < count
      ? code(i, ch) / 32768
      : guards[ch === 0 ? i - count : guards.length - 1 - (i - count)],
  ),
);
type Message = { type: string; data?: ArrayBuffer; limit?: boolean } | ArrayBuffer | 'done';

async function processor(path: URL, opts?: object) {
  const blocks: Message[] = [];
  let Constructor: any;
  const code = await readFile(path, 'utf8');
  new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', code)(
    class {
      port = { onmessage: null, postMessage: (m: Message) => blocks.push(m) };
    },
    (_name: string, type: unknown) => {
      Constructor = type;
    },
    rate,
  );
  return { node: new Constructor(opts), blocks };
}
async function verify(kind: string, blob: Blob, channels: number, floating = false) {
  const bytes = Buffer.from(await blob.arrayBuffer());
  if (process.env.CHROMAFORGE_PCM_EVIDENCE) {
    await mkdir(process.env.CHROMAFORGE_PCM_EVIDENCE, { recursive: true });
    await writeFile(join(process.env.CHROMAFORGE_PCM_EVIDENCE, kind + '.wav'), bytes);
  }
  let data = 12;
  while (data + 8 <= bytes.length && bytes.toString('ascii', data, data + 4) !== 'data') {
    const n = bytes.readUInt32LE(data + 4);
    data += 8 + n + (n % 2);
  }
  assert.equal(bytes.toString('ascii', data, data + 4), 'data');
  assert.equal(bytes.readUInt16LE(20), floating ? 3 : 1);
  assert.equal(bytes.readUInt16LE(22), channels);
  assert.equal(bytes.readUInt32LE(24), rate);
  assert.equal(bytes.readUInt16LE(34), floating ? 32 : 16);
  const size = floating ? 4 : 2;
  assert.equal(bytes.readUInt32LE(data + 4), frames * channels * size);
  let bad = 0,
    guardErrors = 0;
  for (let i = 0; i < frames; i++)
    for (let ch = 0; ch < channels; ch++) {
      const at = data + 8 + (i * channels + ch) * size;
      const got = floating ? bytes.readFloatLE(at) : bytes.readInt16LE(at);
      const want = floating ? input[ch][i] : reference(i, ch);
      if (got !== want) {
        if (i < count) bad++;
        else guardErrors++;
      }
    }
  assert.deepEqual({ bad, guardErrors }, { bad: 0, guardErrors: 0 }, kind + ' decoded WAV');
}
test('live master recorder preserves the PCM16 lattice across AudioWorklet chunks and clips only outside range', async () => {
  const { node, blocks } = await processor(new URL('../src/audio/capture.js', import.meta.url));
  node.port.onmessage({ data: { type: 'start', id: 11, maxFrames: frames } });
  for (let i = 0; i < frames; i += 128) node.process([input.map((x) => x.subarray(i, i + 128))]);
  assert.ok(
    blocks.some(
      (m) => typeof m === 'object' && 'type' in m && m.type === 'end' && m.limit === true,
    ),
  );
  const pcm = blocks.flatMap((m) =>
    m instanceof ArrayBuffer || m === 'done' || m.type !== 'pcm' ? [] : [m.data!],
  );
  assert.equal(pcm.length, 17);
  await verify('master-capture', encodeWav(pcm, rate), 2);
});
test('live PCM24 and float encoding keeps fine detail and truncates a partial last block to the exact frame', async () => {
  const values = [-1.25, -1, -8388607 / 8388608, -1 / 8388608, 0, 1 / 8388608, 8388607 / 8388608, 1, 1.25];
  const expectedCodes = [-8388608, -8388608, -8388607, -1, 0, 1, 8388607, 8388607, 8388607];
  const samples = 4099;
  for (const format of ['pcm24', 'float32'] as const) {
    const { node, blocks } = await processor(new URL('../src/audio/capture.js', import.meta.url));
    node.port.onmessage({ data: { type: 'start', id: 3, maxFrames: samples, format } });
    for (let offset = 0; offset < samples; offset += 128) {
      const input = [0, 1].map((ch) =>
        Float32Array.from({ length: 128 }, (_, i) => values[(offset + i + ch) % values.length]),
      );
      node.process([input]);
    }
    const chunks = blocks.flatMap((m) => m instanceof ArrayBuffer || m === 'done' || m.type !== 'pcm' ? [] : [m.data!]);
    const stride = format === 'pcm24' ? 3 : 4;
    assert.deepEqual(chunks.map((chunk) => chunk.byteLength), [4096 * 2 * stride, 3 * 2 * stride]);
    const bytes = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    for (let i = 0; i < samples; i++) {
      for (let ch = 0; ch < 2; ch++) {
        const at = (i * 2 + ch) * stride, index = (i + ch) % values.length;
        if (format === 'pcm24') assert.equal(bytes.readIntLE(at, 3), expectedCodes[index]);
        else assert.equal(bytes.readFloatLE(at), values[index]);
      }
    }
  }
});
test('offline Studio bounce preserves every PCM16 code, and float stems retain signed over-range samples', async () => {
  for (const floating of [true, false]) {
    const { node, blocks } = await processor(
      new URL('../src/studio/bounce-processor.js', import.meta.url),
      { processorOptions: { frames, floating } },
    );
    for (let i = 0; i < frames; i += 128)
      node.process([input.map((x) => x.subarray(i, i + 128))], [[new Float32Array(128)]]);
    assert.equal(blocks.at(-1), 'done');
    const pcm = blocks.filter((x) => x instanceof ArrayBuffer);
    assert.equal(pcm.length, 3);
    await verify(
      floating ? 'studio-float-stem' : 'studio-pcm-mix',
      encodeWav(pcm, rate, floating ? 'float32' : 'pcm16'),
      2,
      floating,
    );
  }
});
test('Timeline take storage and its original WAV preserve signed PCM16 across asynchronous append boundaries', async () => {
  const writer = await beginAudioAsset({
    name: 'Digital code reference',
    sampleRate: rate,
    channels: 2,
  });
  for (let i = 0; i < frames; i += 8177)
    await writer.append(input.map((x) => x.subarray(i, i + 8177)));
  const asset = await writer.finalize(),
    stored = await openTimelineAudio(asset);
  assert.equal(asset.frames, frames);
  await verify('timeline-take', stored.blob, 2);
});
test('Studio mono sample writer preserves all signed PCM16 codes and bounded guard values', async () => {
  await verify('studio-mic-sample', encodeMicrophoneWav(input[0], rate), 1);
});
