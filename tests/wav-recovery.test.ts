import assert from 'node:assert/strict';
import test from 'node:test';
import 'fake-indexeddb/auto';
import { encodeWav } from '../src/audio/wav';
import {
  deleteRecording,
  listRecordings,
  loadLastWav,
  loadRecording,
  RECORDING_LIMIT,
  renameRecording,
  storeLastWav,
  wavStorageError,
} from '../src/ui/wavRecovery';

const pcm = encodeWav([new Int16Array([0, 12000, -3200, 400]).buffer], 44100);
const floating = encodeWav([new Float32Array([0.1, -1.2, 0.7, 0]).buffer], 48000, 'float32');

async function resetDatabase() {
  await new Promise<void>((resolve, reject) => {
    const deletion = indexedDB.deleteDatabase('chromaforge-wav-recovery');
    deletion.onsuccess = () => resolve();
    deletion.onerror = () => reject(deletion.error);
  });
}

test.beforeEach(async () => {
  await resetDatabase();
  await listRecordings();
});

async function seedLegacy(value: unknown, chunks: [IDBValidKey, ArrayBuffer][] = []) {
  await resetDatabase();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('chromaforge-wav-recovery', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('exports');
      store.put(value, 'latest');
      for (const [key, chunk] of chunks) store.put(chunk, key);
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}
test('a finished master and float stem retain their original filename and exact bytes; invalid and aborted writes preserve the last take', async () => {
  assert.equal(await loadLastWav(), null);
  for (const [name, blob] of [
    ['Café rehearsal.wav', pcm],
    ['Guitar stem.wav', floating],
  ] as const) {
    await storeLastWav({ name, blob });
    const restored = await loadLastWav();
    assert.equal(restored?.name, name);
    assert.deepEqual(await restored!.blob.arrayBuffer(), await blob.arrayBuffer());
  }
  await assert.rejects(storeLastWav({ name: '../bad.wav', blob: pcm }), /readable WAV/);
  await assert.rejects(
    storeLastWav({ name: 'Truncated.wav', blob: pcm.slice(0, 45) }),
    /readable WAV/,
  );
  const put = IDBObjectStore.prototype.put;
  try {
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const req = put.call(this, value, key);
      this.transaction.abort();
      return req;
    };
    await assert.rejects(storeLastWav({ name: 'Interrupted.wav', blob: pcm }));
  } finally {
    IDBObjectStore.prototype.put = put;
  }
  assert.equal((await loadLastWav())?.name, 'Guitar stem.wav');
});

test('a delayed older write cannot replace a newer take', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  class DelayedBlob extends Blob {
    override slice(start?: number, end?: number, type?: string) {
      const part = super.slice(start, end, type);
      const read = part.arrayBuffer.bind(part);
      part.arrayBuffer = async () => {
        await gate;
        return read();
      };
      return part;
    }
  }
  const old = storeLastWav({ name: 'Older take.wav', blob: new DelayedBlob([pcm]) });
  await storeLastWav({ name: 'Newer take.wav', blob: floating });
  release();
  await old;
  assert.equal((await loadLastWav())?.name, 'Newer take.wav');
});

test('damaged records do not become downloads; denied storage rejects cleanly and can be retried', async () => {
  const entry = await storeLastWav({ name: 'Corrupt.wav', blob: pcm });
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('chromaforge-wav-recovery');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    const damaged = await pcm.arrayBuffer();
    new DataView(damaged).setUint32(40, 0xfffffffd, true);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('exports', 'readwrite');
      tx.objectStore('exports').put({ name: 'Corrupt.wav', blob: new Blob([damaged]) }, [
        'wav-file',
        entry.id,
      ]);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
  assert.equal(await loadLastWav(), null);
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')!;
  try {
    Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true });
    await assert.rejects(loadLastWav(), /unavailable/);
    await assert.rejects(storeLastWav({ name: 'Kept in memory.wav', blob: pcm }), /unavailable/);
  } finally {
    Object.defineProperty(globalThis, 'indexedDB', descriptor);
  }
  await storeLastWav({ name: 'Recovered.wav', blob: pcm });
  assert.equal((await loadLastWav())?.name, 'Recovered.wav');
});

const MiB = 1024 * 1024;

async function inspectRecovery<T>(read: (store: IDBObjectStore) => IDBRequest<T>) {
  const open = indexedDB.open('chromaforge-wav-recovery');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('exports', 'readwrite');
      const request = read(tx.objectStore('exports'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const originalPut = IDBObjectStore.prototype.put;

function rejectBlobRecords(beforeBytes?: (bytes: ArrayBuffer) => void) {
  IDBObjectStore.prototype.put = function (value, key) {
    if (value?.blob instanceof Blob)
      throw new DOMException('BlobURLs are not yet supported', 'DataCloneError');
    if (value instanceof ArrayBuffer) beforeBytes?.(value);
    return originalPut.call(this, value, key);
  };
}

function testTake(megabytes: number) {
  const data = new Int16Array((megabytes * MiB) / 2 + 2);
  for (let i = 0; i < data.length; i++) data[i] = ((i * 173) % 65536) - 32768;
  return encodeWav([data.buffer], 48000);
}

test('Blob-restricted storage restores the exact WAV from bounded byte reads, retains earlier takes, and migrates existing Blob records without copying audio', async () => {
  const wave = testTake(3);
  const requested: number[] = [],
    written: number[] = [];
  class BoundedRead extends Blob {
    override arrayBuffer(): Promise<ArrayBuffer> {
      throw Error('A whole-take copy is forbidden');
    }
    override slice(start?: number, end?: number, type?: string) {
      const part = super.slice(start, end, type);
      requested.push(part.size);
      return part;
    }
  }

  await seedLegacy({ name: 'Legacy reader.wav', blob: floating });
  const [legacy] = await listRecordings();
  assert.equal(legacy.source, 'Recovered WAV');
  assert.equal(legacy.size, floating.size);
  assert.deepEqual(await (await loadLastWav())!.blob.arrayBuffer(), await floating.arrayBuffer());
  rejectBlobRecords((bytes) => written.push(bytes.byteLength));
  try {
    await storeLastWav({ name: 'Long rehearsal.wav', blob: new BoundedRead([wave]) });
    assert.equal(Math.max(...requested), MiB);
    assert.deepEqual(written, [MiB, MiB, MiB, wave.size - 3 * MiB]);
    const saved = await loadLastWav();
    assert.equal(saved?.name, 'Long rehearsal.wav');
    assert.equal(saved?.blob.type, 'audio/wav');
    assert.deepEqual(await saved!.blob.arrayBuffer(), await wave.arrayBuffer());
    let keys = await inspectRecovery((store) => store.getAllKeys());
    assert.equal(
      keys.filter((k) => Array.isArray(k) && k[0] === 'wav-chunks-v1' && k[1] === saved!.id).length,
      4,
    );
    const short = await storeLastWav({ name: 'Short second take.wav', blob: pcm });
    assert.equal((await listRecordings()).length, 3);
    assert.deepEqual(
      await (await loadRecording(legacy.id))!.blob.arrayBuffer(),
      await floating.arrayBuffer(),
    );
    await deleteRecording(saved!.id!);
    keys = await inspectRecovery((store) => store.getAllKeys());
    assert.equal(keys.filter((k) => Array.isArray(k) && k[1] === saved!.id).length, 0);
    assert.deepEqual(
      await (await loadRecording(short.id))!.blob.arrayBuffer(),
      await pcm.arrayBuffer(),
    );
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
  await storeLastWav({ name: 'Blob-capable browser.wav', blob: floating });
  assert.equal((await listRecordings()).length, 3);
  assert.equal((await loadLastWav())?.name, 'Blob-capable browser.wav');
});

test('quota failures preserve previous bytes, clean partial chunks, and can be retried after space is available', async () => {
  const wave = testTake(2);
  let writes = 0;
  try {
    rejectBlobRecords();
    await storeLastWav({ name: 'Before quota.wav', blob: floating });
    const previousKeys = await inspectRecovery((store) => store.getAllKeys());
    rejectBlobRecords(() => {
      if (++writes === 2) throw new DOMException('Out of disk space', 'QuotaExceededError');
    });
    await assert.rejects(storeLastWav({ name: 'Full disk.wav', blob: wave }), {
      name: 'QuotaExceededError',
    });
    assert.equal(writes, 2);
    assert.deepEqual(await inspectRecovery((store) => store.getAllKeys()), previousKeys);
    assert.deepEqual(await (await loadLastWav())!.blob.arrayBuffer(), await floating.arrayBuffer());

    let directPuts = 0;
    IDBObjectStore.prototype.put = function () {
      directPuts++;
      throw new DOMException('Full disk, native Blob supported', 'QuotaExceededError');
    };
    await assert.rejects(storeLastWav({ name: 'Full disk.wav', blob: wave }), {
      name: 'QuotaExceededError',
    });
    assert.equal(directPuts, 1, 'a genuine quota rejection does not start a second copy');
    rejectBlobRecords();
    await storeLastWav({ name: 'Freed disk.wav', blob: wave });
    assert.deepEqual(await (await loadLastWav())!.blob.arrayBuffer(), await wave.arrayBuffer());
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
});

test('overlapping byte-fallback writers expose only complete generations and a slower older save never wins', async () => {
  const oldWave = testTake(2);
  const { promise: atSecondChunk, resolve: started } = Promise.withResolvers<void>();
  const { promise: resume, resolve: finish } = Promise.withResolvers<void>();
  class SlowChunks extends Blob {
    override slice(start?: number, end?: number, type?: string) {
      const part = super.slice(start, end, type);
      if (start === MiB) {
        const read = part.arrayBuffer.bind(part);
        part.arrayBuffer = async () => {
          started();
          await resume;
          return read();
        };
      }
      return part;
    }
  }
  rejectBlobRecords();
  try {
    await storeLastWav({ name: 'Before overlapping writes.wav', blob: floating });
    const old = storeLastWav({ name: 'Slow first tab.wav', blob: new SlowChunks([oldWave]) });
    await atSecondChunk;
    assert.equal((await loadLastWav())?.name, 'Before overlapping writes.wav');
    await storeLastWav({ name: 'Fast second tab.wav', blob: pcm });
    finish();
    await old;
    assert.equal((await loadLastWav())?.name, 'Fast second tab.wav');
    assert.deepEqual(await (await loadLastWav())!.blob.arrayBuffer(), await pcm.arrayBuffer());
    const rows = await listRecordings();
    assert.deepEqual(
      rows.map((r) => r.name),
      ['Fast second tab.wav', 'Slow first tab.wav', 'Before overlapping writes.wav'],
    );
    assert.deepEqual(
      await (await loadRecording(rows[1].id))!.blob.arrayBuffer(),
      await oldWave.arrayBuffer(),
    );
    assert.deepEqual(
      await (await loadRecording(rows[2].id))!.blob.arrayBuffer(),
      await floating.arrayBuffer(),
    );
    assert.equal(
      (await inspectRecovery((store) => store.getAllKeys())).some(
        (k) => Array.isArray(k) && k[0] === 'wav-pending',
      ),
      false,
    );
  } finally {
    finish();
    IDBObjectStore.prototype.put = originalPut;
  }
});

test('damaged byte manifests reject missing, extra and incorrectly sized chunks before exposing a download', async () => {
  rejectBlobRecords();
  try {
    for (const damage of ['missing', 'extra', 'short'] as const) {
      const { id } = await storeLastWav({ name: 'Validate chunk sizes.wav', blob: testTake(1) });
      const format = 'wav-chunks-v1';
      if (damage === 'missing') await inspectRecovery((store) => store.delete([format, id, 1]));
      if (damage === 'extra')
        await inspectRecovery((store) => store.put(new ArrayBuffer(4), [format, id, 2]));
      if (damage === 'short')
        await inspectRecovery((store) => store.put(new ArrayBuffer(4), [format, id, 0]));
      assert.equal(await loadLastWav(), null, damage);
    }
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
});

test('asynchronous Blob write failures fall back after the transaction aborts and stale drafts are reclaimed without touching recent work', async () => {
  await inspectRecovery((store) => store.put({ name: 'Earlier browser.wav', blob: pcm }, 'latest'));
  for (const [id, timestamp] of [
    ['expired', Date.now() - 2 * 86400000],
    ['recent', Date.now()],
  ] as const) {
    await inspectRecovery((store) => store.put(timestamp, ['wav-pending', id]));
    await inspectRecovery((store) => store.put(new ArrayBuffer(4), ['wav-chunks-v1', id, 0]));
  }
  IDBObjectStore.prototype.put = function (value, key) {
    if (value?.blob instanceof Blob) {
      // Existing key gives a real asynchronous request error/transaction abort.
      return this.add(value, 'latest');
    }
    return originalPut.call(this, value, key);
  };
  try {
    await storeLastWav({ name: 'Transaction recovery.wav', blob: floating });
    assert.deepEqual(await (await loadLastWav())!.blob.arrayBuffer(), await floating.arrayBuffer());
    const keys = await inspectRecovery((store) => store.getAllKeys());
    assert.equal(keys.filter((key) => Array.isArray(key) && key[1] === 'expired').length, 0);
    assert.equal(keys.filter((key) => Array.isArray(key) && key[1] === 'recent').length, 2);
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
});

test('v1 chunked recovery migrates in place, supports renaming and removes only its own payload', async () => {
  const data = await floating.arrayBuffer(),
    bytesKey = ['wav-chunks-v1', 'old-generation', 0];
  await seedLegacy(
    {
      format: 'wav-chunks-v1',
      id: 'old-generation',
      name: 'Old stem.wav',
      size: data.byteLength,
      finishedAt: 1700000000000,
    },
    [[bytesKey, data]],
  );
  const [legacy] = await listRecordings();
  assert.equal(legacy.finishedAt, 1700000000000);
  assert.deepEqual(await inspectRecovery((s) => s.getAllKeys()), ['latest', bytesKey]);
  const newFile = await storeLastWav({ blob: pcm, name: 'Old stem.wav' }, 'Timeline export', 'Set');
  assert.equal(await renameRecording(legacy.id, '  Old print.WAV '), 'Old print.wav');
  const migrated = await loadRecording(legacy.id);
  assert.equal(migrated!.name, 'Old print.wav');
  assert.deepEqual(await migrated!.blob.arrayBuffer(), data);
  const rows = await listRecordings();
  assert.deepEqual(
    rows.map((r) => [r.source, r.project, r.name]),
    [
      ['Timeline export', 'Set', 'Old stem.wav'],
      ['Recovered WAV', '', 'Old print.wav'],
    ],
  );
  assert.equal(rows[1].audio?.rate, 48000);
  assert.equal(rows[0].audio?.rate, 44100);
  assert.equal(rows[0].audio?.channels, 2);
  await assert.rejects(renameRecording(legacy.id, '../path'), /filename/);
  await deleteRecording(legacy.id);
  assert.equal(await loadRecording(legacy.id), null);
  assert.deepEqual(await inspectRecovery((s) => s.getAllKeys()), [['wav-file', newFile.id]]);
  await assert.rejects(renameRecording(legacy.id, 'Again'), /removed/);
  assert.equal((await loadLastWav())?.id, newFile.id);
});

test('the shelf limit preserves every earlier recording and permits retry after an explicit deletion', async () => {
  const full = await Promise.all(
    Array.from({ length: RECORDING_LIMIT }, (_, i) =>
      storeLastWav({ name: 'Take ' + i + '.wav', blob: pcm }),
    ),
  );
  const before = await listRecordings();
  await assert.rejects(
    storeLastWav({ name: 'One more.wav', blob: floating }),
    /Recordings is full/,
  );
  assert.deepEqual(await listRecordings(), before);
  await deleteRecording(full[12].id);
  await storeLastWav({ name: 'One more.wav', blob: floating });
  assert.equal((await listRecordings()).length, RECORDING_LIMIT);
  assert.deepEqual(
    await (await loadRecording(full[0].id))!.blob.arrayBuffer(),
    await pcm.arrayBuffer(),
  );
  assert.deepEqual(await (await loadLastWav())!.blob.arrayBuffer(), await floating.arrayBuffer());
});

test('storage errors from another realm retain their name and usable recovery instructions', async () => {
  const quota = { name: 'QuotaExceededError', message: 'Host rejected write' };
  assert.match(wavStorageError(quota), /Browser storage is full/);
  assert.equal(
    wavStorageError({ name: 'UnknownError', message: 'Storage is blocked' }),
    'Storage is blocked',
  );
  IDBObjectStore.prototype.put = function (value, key) {
    if (value?.blob instanceof Blob) throw { name: 'DataCloneError', message: 'No Blob support' };
    return originalPut.call(this, value, key);
  };
  try {
    const entry = await storeLastWav({ name: 'Foreign errors.wav', blob: floating });
    const restored = await loadRecording(entry.id);
    assert.deepEqual(await restored!.blob.arrayBuffer(), await floating.arrayBuffer());
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
});

test('a colliding recording ID cannot overwrite or clean up previously published bytes', async (t) => {
  t.mock.method(globalThis.crypto, 'randomUUID', () => 'same-recording');
  rejectBlobRecords();
  try {
    const original = await storeLastWav({ name: 'First.wav', blob: floating });
    await assert.rejects(storeLastWav({ name: 'Second.wav', blob: pcm }), /already exists/);
    assert.deepEqual(
      await (await loadRecording(original.id))!.blob.arrayBuffer(),
      await floating.arrayBuffer(),
    );
    assert.equal((await listRecordings()).length, 1);
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
});
