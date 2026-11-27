import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {
  beginAudioTakeGroup,
  recoverAudioDrafts,
  finishAudioDraft,
  discardAudioDraft,
  recoverAudioTakeGroups,
  finishAudioTakeGroup,
  ackAudioTakeGroup,
  discardAudioTakeGroup,
  openTimelineAudio,
  readTimelineAudio,
} from '../src/timeline/assets';
const options = {
  sampleRate: 8000,
  lanes: [
    { name: 'Room', channels: 2 as const, target: 't1', label: '1 + 2' },
    { name: 'Bass', channels: 1 as const, target: null, label: '3' },
  ],
};
const input = (value: number) => [0.25, -0.5, value].map((v) => new Float32Array(128).fill(v));
test('multichannel append is atomic, retryable, aligns mono/stereo frames and leaves a receipt until explicit acknowledge', async () => {
  const w = await beginAudioTakeGroup(options);
  await w.append(input(0.7));
  const original = IDBObjectStore.prototype.add;
  let seen = 0;
  IDBObjectStore.prototype.add = function (value, key) {
    const req = original.call(this, value, key);
    if (this.name === 'parts' && ++seen === 2) this.transaction.abort();
    return req;
  };
  try {
    await assert.rejects(w.append(input(0.4)));
  } finally {
    IDBObjectStore.prototype.add = original;
  }
  await w.append(input(-0.25));
  await assert.rejects(finishAudioTakeGroup(w.id), /currently recording/);
  assert.ok(!(await recoverAudioTakeGroups()).some((d) => d.id === w.id));
  await w.preserve();
  assert.ok(!(await recoverAudioDrafts()).some((d) => d.id === w.id));
  assert.equal((await recoverAudioTakeGroups()).find((d) => d.id === w.id)?.frames, 256);
  await assert.rejects(ackAudioTakeGroup(w.id), /Finish/);
  await assert.rejects(finishAudioDraft(w.id), /as a group/);
  await assert.rejects(discardAudioDraft(w.id), /as a group/);
  const takes = await finishAudioTakeGroup(w.id);
  assert.deepEqual(
    takes.map((t) => [t.label, t.target, t.asset.frames, t.asset.channels]),
    [
      ['1 + 2', 't1', 256, 2],
      ['3', null, 256, 1],
    ],
  );
  const room = await openTimelineAudio(takes[0].asset),
    bass = await openTimelineAudio(takes[1].asset);
  const [left, right] = await room.readFrames(100, 140);
  for (const n of left) assert.equal(n, 0.25);
  for (const n of right) assert.equal(n, -0.5);
  const [low] = await bass.readFrames(0, 256);
  assert.ok(Math.abs(low[0] - 0.7) < 0.00005);
  assert.equal(low[128], -0.25);
  assert.deepEqual(await finishAudioTakeGroup(w.id), takes);
  assert.ok((await recoverAudioTakeGroups()).some((d) => d.id === w.id));
  await ackAudioTakeGroup(w.id);
  await ackAudioTakeGroup(w.id);
  assert.ok(!(await recoverAudioTakeGroups()).some((d) => d.id === w.id));
  assert.equal((await readTimelineAudio(takes[0].asset.id)).size, takes[0].asset.bytes);
});
test('a failed finalized lane commit preserves the full group and permits retry without publishing partial audio', async () => {
  const w = await beginAudioTakeGroup(options);
  await w.append(input(-0.87));
  const put = IDBObjectStore.prototype.put;
  let writes = 0;
  const ids: string[] = [];
  IDBObjectStore.prototype.put = function (value, key) {
    const req = put.call(this, value, key);
    if (this.name === 'audio') {
      ids.push(String(key));
      if (++writes === 2) this.transaction.abort();
    }
    return req;
  };
  try {
    await assert.rejects(w.finalize());
  } finally {
    IDBObjectStore.prototype.put = put;
  }
  assert.equal(writes, 2);
  for (const id of ids) await assert.rejects(readTimelineAudio(id));
  const finished = await w.finalize();
  assert.equal(finished.length, 2);
  await ackAudioTakeGroup(w.id);
});
test('reject malformed channel blocks without reserving frames, recover a cancelled group and discard it', async () => {
  const w = await beginAudioTakeGroup(options);
  await assert.rejects(w.append(input(0).slice(1)), /Invalid/);
  await w.append(input(0.32));
  await w.preserve();
  await discardAudioTakeGroup(w.id);
  await assert.rejects(finishAudioTakeGroup(w.id), /unavailable/);
  const empty = await beginAudioTakeGroup(options);
  await empty.abort();
  assert.ok(!(await recoverAudioTakeGroups()).some((d) => d.id === empty.id));
});
