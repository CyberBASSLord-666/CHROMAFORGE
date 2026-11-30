import assert from 'node:assert/strict';
import test from 'node:test';
import 'fake-indexeddb/auto';
import { encodeWav } from '../src/audio/wav';
import { collectionMember, decodeCollections, encodeCollections, readCollections, updateCollections } from '../src/model/collections';
import { crc32 } from '../src/timeline/digest';
import { exportRecordingBackup, importRecordingBackup, MAX_RECORDING_BACKUP_BYTES } from '../src/ui/recordingTransfer';
import { listRecordings, loadRecording, renameRecording, storeLastWav } from '../src/ui/wavRecovery';

Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {} } });
async function fresh() {
  for (const name of ['chromaforge-wav-recovery', 'chromaforge-content-collections']) {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }
}
test.beforeEach(fresh);
const name = 'Same name.wav';
const original = encodeWav([new Int16Array([1000, -500, 30000, -20000]).buffer], 44100);
const other = encodeWav([new Int16Array([999, -500, 30000, -20000]).buffer], 44100);

async function replaceManifest(file: Blob, patch: Record<string, unknown>, audio?: Blob) {
  const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const view = new DataView(header.buffer);
  const start = 16 + view.getUint32(8, true);
  const data = JSON.parse(await file.slice(16, start).text());
  const bytes = new TextEncoder().encode(JSON.stringify({ ...data, ...patch }));
  view.setUint32(8, bytes.length, true);
  view.setUint32(12, crc32(bytes), true);
  return new Blob([header, bytes, audio ?? file.slice(start)]);
}

test('a recorded WAV carries only its own collections to an empty browser, preserving exact audio, local renames and independent takes', async () => {
  const a = await storeLastWav({ name, blob: original }, 'Studio export', 'Night rehearsal', 1400);
  const b = await storeLastWav({ name, blob: other });
  const c = await storeLastWav({ name, blob: original });
  const key = collectionMember('recording', a.id);
  await updateCollections(() => [
    { id: 'set', name: 'Set list', members: ['sound:piano', key] },
    { id: 'private', name: 'Unrelated', members: ['demo:song'] },
  ]);
  await renameRecording(a.id, 'Encore');
  const backups = await Promise.all([a, b, c].map(exportRecordingBackup));
  assert.equal(backups[0].name, 'Encore.chromatake');
  const mixed = encodeCollections(await readCollections());
  assert.equal(JSON.parse(mixed).version, 2);
  assert.throws(() => decodeCollections(mixed.replace('"version":2', '"version":1')), /version 2/);
  assert.equal(JSON.parse(encodeCollections([{ id: 'set', name: 'Set', members: ['demo:song'] }])).version, 1);
  await fresh();
  await updateCollections(() => [{ id: 'mine', name: 'SET LIST', members: ['demo:mine'] }]);
  for (const { blob } of backups) assert.equal((await importRecordingBackup(blob)).added, true);
  let entries = await listRecordings();
  assert.equal(entries.length, 3);
  assert.deepEqual(entries.find((e) => e.id === a.id), { ...a, name: 'Encore.wav' });
  for (const [id, expected] of [[a.id, original], [b.id, other], [c.id, original]] as const) {
    assert.deepEqual(await (await loadRecording(id))!.blob.arrayBuffer(), await expected.arrayBuffer());
  }
  assert.deepEqual(await readCollections(), [{ id: 'mine', name: 'SET LIST', members: ['demo:mine', key] }]);
  await renameRecording(a.id, 'Local name');
  const repeated = await importRecordingBackup(backups[0].blob);
  assert.equal(repeated.added, false);
  assert.equal(repeated.entry.name, 'Local name.wav');
  entries = await listRecordings();
  assert.equal(entries.length, 3);
});

test('corrupt audio, bad manifests, colliding take IDs and oversized backups leave the destination intact', async () => {
  const a = await storeLastWav({ name, blob: original });
  const b = await storeLastWav({ name, blob: other });
  const pack = await exportRecordingBackup(a);
  const corrupt = new Blob([pack.blob.slice(0, -1), Uint8Array.of(0x79)]);
  await assert.rejects(importRecordingBackup(corrupt), /checksum/);
  await assert.rejects(importRecordingBackup(await replaceManifest(pack.blob, { id: b.id })), /different WAV/);
  await assert.rejects(importRecordingBackup(await replaceManifest(pack.blob, { name: '../escape.wav' })), /metadata/);
  await assert.rejects(importRecordingBackup(await replaceManifest(pack.blob, { collections: [{ id: 'x', name: 'X' }, { id: 'x', name: 'Y' }] })), /unique/);
  await assert.rejects(importRecordingBackup(pack.blob.slice(0, 35)), /complete/);
  const unreadable = await replaceManifest(pack.blob, {}, new Blob([new Uint8Array(original.size)]));
  await assert.rejects(importRecordingBackup(unreadable), /unreadable WAV/);
  class Oversize extends Blob {
    override get size() { return MAX_RECORDING_BACKUP_BYTES + 1024 * 1024; }
    override slice(): Blob { throw Error('oversize bytes should never be opened'); }
  }
  await assert.rejects(importRecordingBackup(new Oversize()), /256 MiB/);
  await assert.rejects(exportRecordingBackup({ ...a, size: MAX_RECORDING_BACKUP_BYTES + 1 }), /Download WAV/);
  assert.deepEqual(await (await loadRecording(b.id))!.blob.arrayBuffer(), await other.arrayBuffer());
  assert.deepEqual(await readCollections(), []);
  assert.equal((await listRecordings()).length, 2);
});

test('capacity is checked before saving and an interrupted collections write can be retried without duplicating audio', async (t) => {
  const row = await storeLastWav({ name, blob: original });
  const key = collectionMember('recording', row.id);
  await updateCollections(() => [{ id: 'shared', name: 'Encore', members: [key] }]);
  const backup = await exportRecordingBackup(row);
  await fresh();
  await updateCollections(() => Array.from({ length: 64 }, (_, i) => ({ id: 'g' + i, name: 'Group ' + i, members: [] })));
  await assert.rejects(importRecordingBackup(backup.blob), /64 collections/);
  assert.equal((await listRecordings()).length, 0);
  await fresh();
  const put = IDBObjectStore.prototype.put;
  const fail = t.mock.method(IDBObjectStore.prototype, 'put', function(this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    const request = put.call(this, value, key);
    if (this.name === 'library') this.transaction.abort();
    return request;
  });
  await assert.rejects(importRecordingBackup(backup.blob), /WAV is on the shelf. Reimport/);
  assert.equal((await listRecordings()).length, 1);
  assert.deepEqual(await readCollections(), []);
  fail.mock.restore();
  assert.equal((await importRecordingBackup(backup.blob)).added, false);
  assert.deepEqual((await readCollections())[0].members, [key]);
});

test('an old singleton WAV adopts a unique persistent collection identity before it is moved', async () => {
  await listRecordings();
  await new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('chromaforge-wav-recovery');
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(['exports', 'recordings'], 'readwrite');
      tx.objectStore('exports').put({ blob: original, name }, 'latest');
      tx.objectStore('recordings').put({ id: 'legacy-latest', name, size: original.size, finishedAt: 0, source: 'Recovered WAV', project: '', audio: null });
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
    open.onerror = () => reject(open.error);
  });
  const [first] = await listRecordings();
  assert.ok(first.collectionId);
  assert.notEqual(first.collectionId, 'legacy-latest');
  const [again] = await listRecordings();
  assert.equal(again.collectionId, first.collectionId);
  await updateCollections(() => [{ id: 'vintage', name: 'Vintage', members: [collectionMember('recording', first.collectionId!)] }]);
  const pack = await exportRecordingBackup(first);
  assert.equal((await importRecordingBackup(pack.blob)).added, false);
  assert.equal((await listRecordings()).length, 1);
  await fresh();
  const { entry } = await importRecordingBackup(pack.blob);
  assert.equal(entry.id, first.collectionId);
  assert.deepEqual(await (await loadRecording(entry.id))!.blob.arrayBuffer(), await original.arrayBuffer());
  assert.deepEqual((await readCollections())[0].members, [collectionMember('recording', entry.id)]);
});

test('restoring a multi-megabyte recording reads audio bytes in slices of at most one MiB', async () => {
  const longWave = encodeWav([new Int16Array(2 * 1024 * 1024).buffer], 48000);
  const row = await storeLastWav({ name, blob: longWave });
  const backup = await exportRecordingBackup(row);
  await fresh();
  const reads: number[] = [];
  function measure(blob: Blob): Blob {
    const slice = blob.slice.bind(blob), read = blob.arrayBuffer.bind(blob);
    blob.slice = (start, end, type) => measure(slice(start, end, type));
    blob.arrayBuffer = async () => {
      reads.push(blob.size);
      assert.ok(blob.size <= 1024 * 1024, 'unbounded read of ' + blob.size);
      return read();
    };
    return blob;
  }
  const restored = await importRecordingBackup(measure(backup.blob));
  assert.equal(restored.entry.size, longWave.size);
  assert.equal(Math.max(...reads), 1024 * 1024);
});
