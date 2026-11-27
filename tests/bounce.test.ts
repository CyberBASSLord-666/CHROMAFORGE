import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import {
  bounceFrames,
  MAX_BOUNCE_SECONDS,
  BOUNCE_RATE,
  stemEntry,
  stemZip,
  stemZipBytes,
} from '../src/studio/bounce';
test('render budgets include tail frames and archive overhead and CRC of chunked Blob members', async () => {
  assert.equal(bounceFrames(MAX_BOUNCE_SECONDS), BOUNCE_RATE * MAX_BOUNCE_SECONDS);
  assert.throws(() => bounceFrames(MAX_BOUNCE_SECONDS + 0.001), /20 minutes/);
  assert.throws(() => bounceFrames(NaN), /time/);
  const frames = 200000,
    name = '01-Wårm.wav';
  const payload = new Uint8Array(frames * 8 + 58);
  payload[1070000] = 129;
  const blob = new Blob([payload]),
    signal = new AbortController();
  const entry = await stemEntry(name, blob, signal.signal, () => {}),
    zip = stemZip([entry]);
  assert.equal(zip.size, stemZipBytes(frames, [name]));
  assert.deepEqual(unzipSync(new Uint8Array(await zip.arrayBuffer()))[name], payload);
  signal.abort();
  await assert.rejects(
    stemEntry(name, blob, signal.signal, () => {}),
    { name: 'AbortError' },
  );
});
test('encoder worklet keeps stereo and headroom and flushes the exact fractional last quantum', async () => {
  const code = await readFile(
    new URL('../src/studio/bounce-processor.js', import.meta.url),
    'utf8',
  );
  for (const floating of [false, true]) {
    let C: any;
    const blocks: ArrayBuffer[] = [];
    let ended = false;
    class Processor {
      port = {
        postMessage(v: ArrayBuffer | string) {
          if (typeof v === 'string') ended = true;
          else blocks.push(v);
        },
      };
    }
    new Function('AudioWorkletProcessor', 'registerProcessor', code)(
      Processor,
      (_: string, component: any) => (C = component),
    );
    const frames = 32768 + 73,
      n = new C({ processorOptions: { frames, floating } }),
      out = new Float32Array(128);
    const input = [[new Float32Array(128).fill(1.25), new Float32Array(128).fill(-0.25)]];
    for (let i = 0; i < frames; i += 128) n.process(input, [[out]]);
    assert.equal(ended, true);
    assert.equal(blocks.length, 2);
    assert.ok(out.every((x) => x === 0));
    const last = floating ? new Float32Array(blocks[1]) : new Int16Array(blocks[1]);
    assert.equal(last.length, 73 * 2);
    assert.equal(last[0], floating ? 1.25 : 32767);
    assert.equal(last[1], floating ? -0.25 : -8192);
  }
});
