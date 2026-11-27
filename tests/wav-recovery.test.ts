import assert from 'node:assert/strict';
import test from 'node:test';
import 'fake-indexeddb/auto';
import { encodeWav } from '../src/audio/wav';
import { loadLastWav, storeLastWav } from '../src/ui/wavRecovery';

const pcm = encodeWav([new Int16Array([0, 12000, -3200, 400]).buffer], 44100);
const floating = encodeWav([new Float32Array([0.1, -1.2, 0.7, 0]).buffer], 48000, 'float32');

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
      tx.objectStore('exports').put({ name: 'Corrupt.wav', blob: new Blob([damaged]) }, 'latest');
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

test('Blob-restricted storage restores the exact WAV from bounded byte reads, cleans obsolete generations, and continues reading legacy Blob records', async () => {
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

  await inspectRecovery((store) =>
    store.put({ name: 'Legacy reader.wav', blob: floating }, 'latest'),
  );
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
    assert.equal((await inspectRecovery((store) => store.getAllKeys())).length, 5);
    await storeLastWav({ name: 'Short replacement.wav', blob: pcm });
    assert.equal((await inspectRecovery((store) => store.getAllKeys())).length, 2);
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
  await storeLastWav({ name: 'Blob-capable browser.wav', blob: floating });
  assert.deepEqual(await inspectRecovery((store) => store.getAllKeys()), ['latest']);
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
    assert.equal((await inspectRecovery((store) => store.getAllKeys())).length, 2);
  } finally {
    finish();
    IDBObjectStore.prototype.put = originalPut;
  }
});

test('damaged byte manifests reject missing, extra and incorrectly sized chunks before exposing a download', async () => {
  rejectBlobRecords();
  try {
    for (const damage of ['missing', 'extra', 'short'] as const) {
      await storeLastWav({ name: 'Validate chunk sizes.wav', blob: testTake(1) });
      const keys = await inspectRecovery((store) => store.getAllKeys());
      const [format, id] = keys.find((key) => Array.isArray(key)) as [string, string, number];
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
      return this.add(value, key);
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
