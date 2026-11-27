import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  storeTimelineAudio,
  inspectTimelineAudio,
  checkProjectAssets,
  persistAudioBatch,
  readTimelineAudio,
  readTimelineFrames,
  openTimelineAudio,
  beginAudioAsset,
  finishAudioDraft,
  beginAudioTakeGroup,
  finishAudioTakeGroup,
  ackAudioTakeGroup,
} from '../src/timeline/assets';

function file(frames: number, seed = 0) {
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(44100, 24);
  wav.writeUInt32LE(88200, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) wav.writeInt16LE(((i * 23 + seed) % 25637) - 12818, 44 + 2 * i);
  return wav;
}
async function db() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const q = indexedDB.open('chromaforge-timeline');
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  });
}
async function keys(database: IDBDatabase) {
  return new Promise<IDBValidKey[]>((resolve, reject) => {
    const q = database.transaction('audio').objectStore('audio').getAllKeys();
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  });
}
test('Blob-denying storage retains bounded PCM ranges, atomic import rollback and old Blob assets and recording drafts', async () => {
  const original = IDBObjectStore.prototype.put;
  const originalAdd = IDBObjectStore.prototype.add;
  let failPublication = false,
    largest = 0;
  IDBObjectStore.prototype.put = function (value, key) {
    if (value instanceof Blob || value?.blob instanceof Blob)
      throw new DOMException('Cannot clone blob', 'UnknownError');
    if (value instanceof ArrayBuffer) largest = Math.max(largest, value.byteLength);
    if (failPublication && typeof key === 'string' && this.name === 'audio') {
      failPublication = false;
      throw new DOMException('Deliberate commit failure', 'QuotaExceededError');
    }
    return original.call(this, value, key);
  };
  IDBObjectStore.prototype.add = function (value, key) {
    if (value instanceof Blob) throw new DOMException('Cannot clone blob', 'UnknownError');
    return originalAdd.call(this, value, key);
  };
  let database: IDBDatabase | undefined;
  try {
    const length = 650000,
      raw = file(length),
      item = await storeTimelineAudio(new Blob([raw]), 'private.wav');
    database = await db();
    await checkProjectAssets([item]);
    assert.equal(largest, 1024 ** 2);
    const at = (1024 ** 2 - 44) / 2 - 1;
    const pcm = await readTimelineFrames(item, at, 3);
    assert.deepEqual(
      [...pcm[0]],
      Array.from({ length: 3 }, (_, i) => raw.readInt16LE(44 + 2 * (at + i)) / 32768),
    );
    const publicReader = await openTimelineAudio(item);
    assert.deepEqual(Buffer.from(await publicReader.blob.arrayBuffer()), raw);
    const prior = await keys(database);
    const other = await inspectTimelineAudio(new Blob([file(702130, 43)]), 'other');
    const existing = await inspectTimelineAudio(new Blob([raw]), 'old');
    failPublication = true;
    await assert.rejects(persistAudioBatch([existing, other], true), /Deliberate commit failure/);
    assert.deepEqual(await keys(database), prior);
    await assert.rejects(readTimelineAudio(other.ref.id), /Missing/);
    assert.deepEqual(Buffer.from(await (await readTimelineAudio(item.id)).arrayBuffer()), raw);
    const legacy = await inspectTimelineAudio(new Blob([file(2048, 19)]), 'legacy');
    await new Promise<void>((resolve, reject) => {
      const tx = database!.transaction(['audio', 'drafts', 'parts'], 'readwrite');
      original.call(tx.objectStore('audio'), legacy, legacy.ref.id);
      original.call(
        tx.objectStore('drafts'),
        { id: 'legacy-draft', name: 'legacy', sampleRate: 44100, channels: 1, frames: 2, parts: 1 },
        'legacy-draft',
      );
      original.call(tx.objectStore('parts'), new Blob([new Int16Array([1234, -1234])]), [
        'legacy-draft',
        0,
      ]);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    assert.deepEqual(
      Buffer.from(await (await readTimelineAudio(legacy.ref.id)).arrayBuffer()),
      file(2048, 19),
    );
    const migrated = await finishAudioDraft('legacy-draft');
    assert.deepEqual(
      [...(await readTimelineFrames(migrated, 0, 2))[0]],
      [1234 / 32768, -1234 / 32768],
    );
    const draft = await beginAudioAsset({ name: 'Take', sampleRate: 44100, channels: 1 });
    await draft.append([Float32Array.of(0.25, -0.5)]);
    await draft.preserve();
    const finished = await finishAudioDraft(draft.id);
    assert.deepEqual([...(await readTimelineFrames(finished, 0, 2))[0]], [0.25, -0.5]);
    const group = await beginAudioTakeGroup({
      sampleRate: 44100,
      lanes: [
        { name: 'near', channels: 1, target: null, label: '1' },
        { name: 'far', channels: 1, target: null, label: '2' },
      ],
    });
    await group.append([Float32Array.of(0.5, 0.25), Float32Array.of(-0.25, -0.5)]);
    await group.preserve();
    const takes = await finishAudioTakeGroup(group.id);
    assert.deepEqual(await finishAudioTakeGroup(group.id), takes);
    assert.deepEqual([...(await readTimelineFrames(takes[1].asset, 0, 2))[0]], [-0.25, -0.5]);
    await ackAudioTakeGroup(group.id);
  } finally {
    database?.close();
    IDBObjectStore.prototype.put = original;
    IDBObjectStore.prototype.add = originalAdd;
  }
});
