import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { TakeQueue, takeStartBeat } from '../src/timeline/takeQueue';
import { beatToSeconds, secondsToBeat } from '../src/timeline/model';

test('failed storage writes retry the original block in order, without duplicating already committed samples', async () => {
  const committed: number[] = [];
  let failed = true,
    errors = 0,
    credits = 0;
  const queue = new TakeQueue(
    async ([frames]) => {
      if (frames[0] === 2 && failed) {
        failed = false;
        throw Error('disk full');
      }
      committed.push(frames[0]);
    },
    () => credits++,
    () => errors++,
  );
  for (const n of [1, 2, 3, 4]) queue.push([Float32Array.of(n)]);
  await assert.rejects(queue.finish(), /disk full/);
  assert.deepEqual(committed, [1]);
  assert.equal(credits, 1);
  assert.equal(errors, 1);
  await queue.finish(true);
  assert.deepEqual(committed, [1, 2, 3, 4]);
  assert.equal(credits, 4);
});
test('capture alignment preserves the stopped cursor and compensates callback time and calibrated hardware delay while playing', () => {
  assert.equal(takeStartBeat(6.75, 120, false, 0.17, 90), 6.75);
  assert.ok(Math.abs(takeStartBeat(8.18, 120, true, 0.04, 50) - 8) < 1e-9);
  assert.equal(takeStartBeat(0.02, 120, true, 0.01, 50), 0);
});
test('hardware offset crosses a tempo boundary using the map at the recorded audio frame', () => {
  const tempo = [
    { beat: 0, bpm: 120 },
    { beat: 4, bpm: 60 },
  ];
  const current = 4.05;
  const anchored = takeStartBeat(current, 60, true, 0.05, 100, (s) =>
    secondsToBeat(beatToSeconds(current, tempo) - s, tempo),
  );
  assert.ok(Math.abs(anchored - 3.8) < 1e-9);
});
async function processor(receive: (m: any) => void) {
  const code = await readFile(
    new URL('../src/timeline/take-processor.js', import.meta.url),
    'utf8',
  );
  let C: any;
  const globals = {
    sampleRate: 48000,
    currentTime: 0,
    AudioWorkletProcessor: class {
      port = { postMessage: receive, onmessage: null };
    },
    registerProcessor: (_: string, module: any) => {
      C = module;
    },
  };
  // Build a worklet scope with the native JS intrinsics, matching the browser render thread.
  new Function(
    'AudioWorkletProcessor',
    'registerProcessor',
    'sampleRate',
    'clock',
    code.replace(/\bcurrentTime\b/g, 'clock.currentTime'),
  )(globals.AudioWorkletProcessor, globals.registerProcessor, 48000, globals);
  const node = new C({ processorOptions: { channels: 2 } });
  const send = (type: string, other = {}) => node.port.onmessage({ data: { type, ...other } });
  return { node, send, globals };
}
test('twelve-minute stereo worklet take streams bounded chunks, preserves both channels and never routes input into speakers', async () => {
  let frames = 0,
    max = 0,
    first = 0,
    finished = '',
    count = 0;
  const { node, send, globals } = await processor((m) => {
    if (m.type === 'first') first++;
    if (m.type === 'finished') finished = m.reason;
    if (m.type === 'chunk') {
      assert.equal(m.pcm.length, 2);
      assert.equal(m.pcm[0][0], 0.25);
      assert.equal(m.pcm[1].at(-1), -0.5);
      const n = m.pcm[0].length;
      max = Math.max(max, n);
      frames += n;
      count++;
      send('ack');
    }
  });
  send('record', { maxFrames: 48000 * 720 + 33 });
  const left = new Float32Array(128).fill(0.25),
    right = new Float32Array(128).fill(-0.5),
    out = new Float32Array(128);
  for (let i = 0; i < Math.ceil((48000 * 720 + 33) / 128); i++) {
    globals.currentTime = (i * 128) / 48000;
    node.process([[left, right]], [[out]]);
  }
  assert.equal(frames, 48000 * 720 + 33);
  assert.equal(max, 16384);
  assert.equal(count, Math.ceil(frames / 16384));
  assert.ok(finished.includes('limit'));
  assert.equal(first, 1);
  assert.ok(out.every((x) => x === 0));
});
test('slow disk / blocked main thread stops safely at the last credited boundary, and transient empty inputs preserve the clock', async () => {
  const blocks: any[] = [];
  let reason = '',
    firstTime = -1;
  const { node, send, globals } = await processor((m) => {
    if (m.type === 'chunk') blocks.push(m.pcm);
    else if (m.type === 'finished') reason = m.reason;
    else if (m.type === 'first') firstTime = m.at;
  });
  send('record', { maxFrames: 48000 * 600 });
  const audio = new Float32Array(128).fill(0.5),
    out = new Float32Array(128);
  node.process([[]], [[out]]);
  assert.equal(firstTime, -1);
  globals.currentTime = 0.03;
  node.process([[audio, audio]], [[out]]);
  for (let i = 0; i < 2048; i++) node.process([[]], [[out]]);
  assert.equal(blocks.length, 8);
  assert.equal(firstTime, 0.03);
  assert.equal(blocks[0][0][127], 0.5);
  assert.equal(blocks[0][0][128], 0);
  assert.ok(reason.includes('keep up'));
});

test('a worklet punch-out between quanta writes one aligned stereo tail and closes exactly once', async () => {
  const chunks: Float32Array[][] = [];
  const endings: string[] = [];
  const { node, send } = await processor((m) => {
    if (m.type === 'chunk') chunks.push(m.pcm);
    if (m.type === 'finished') endings.push(m.reason);
  });
  const left = Float32Array.from({ length: 128 }, (_, i) => i / 128);
  const right = Float32Array.from(left, value => -value);
  const tick = () => node.process([[left, right]], [[new Float32Array(128)]]);
  send('record', { maxFrames: 48000 });
  tick();
  send('punch-end', { frame: 199 });
  tick();
  tick();
  send('stop');
  assert.deepEqual(endings, ['Punch-out reached.']);
  assert.equal(chunks.length, 1);
  assert.deepEqual(chunks[0].map(channel => channel.length), [199, 199]);
  assert.equal(chunks[0][0][198], 70 / 128);
  assert.equal(chunks[0][1][198], -70 / 128);
});
