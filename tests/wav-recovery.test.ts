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
