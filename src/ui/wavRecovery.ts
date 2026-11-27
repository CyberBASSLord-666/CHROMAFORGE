export interface SavedWav {
  blob: Blob;
  name: string;
}

const DATABASE = 'chromaforge-wav-recovery';
const STORE = 'exports';
const KEY = 'latest';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) throw Error('WAV recovery storage is unavailable in this browser.');
    const request = indexedDB.open(DATABASE, 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(request.error || Error('Could not open WAV recovery storage.'));
    request.onblocked = () => {
      blocked = true;
      reject(Error('Close older CHROMAFORGE tabs to open WAV recovery storage.'));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) db.close();
      else {
        db.onversionchange = () => db.close();
        resolve(db);
      }
    };
  });
}

function validName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.length <= 255 &&
    /^.+\.wav$/iu.test(name) &&
    !/[\\/\u0000-\u001f]/u.test(name)
  );
}

async function validWav({ blob, name }: SavedWav) {
  return validName(name) && blob instanceof Blob && (await readWavMetadata(blob)) !== null;
}

// Read only container headers. Live masters can exceed 100 MiB.
export async function readWavMetadata(blob: Blob) {
  if (blob.size < 44 || blob.size > 0xffffffff + 8) return null;
  const header = new DataView(await blob.slice(0, 12).arrayBuffer());
  if (
    header.getUint32(0) !== 0x52494646 ||
    header.getUint32(8) !== 0x57415645 ||
    header.getUint32(4, true) !== blob.size - 8
  )
    return null;

  let offset = 12,
    blockAlign = 0,
    dataSize = 0;
  let details: { rate: number; bits: number; channels: number; format: number } | undefined;
  for (let chunks = 0; chunks < 128 && offset + 8 <= blob.size; chunks++) {
    const view = new DataView(await blob.slice(offset, offset + 24).arrayBuffer());
    const kind = view.getUint32(0),
      size = view.getUint32(4, true);
    offset += 8 + size + (size & 1);
    if (offset > blob.size) return null;
    if (kind === 0x666d7420) {
      // fmt
      if (size < 16) return null;
      const format = view.getUint16(8, true),
        channels = view.getUint16(10, true);
      const rate = view.getUint32(12, true),
        bits = view.getUint16(22, true);
      blockAlign = view.getUint16(20, true);
      if (
        ![1, 3, 0xfffe].includes(format) ||
        !channels ||
        !rate ||
        !bits ||
        blockAlign !== channels * Math.ceil(bits / 8) ||
        view.getUint32(16, true) !== rate * blockAlign
      )
        return null;
      details = { rate, bits, channels, format };
    } else if (kind === 0x64617461) dataSize = size; // data
    if (details && blockAlign && dataSize) {
      if (dataSize % blockAlign) return null;
      return { ...details, seconds: dataSize / blockAlign / details.rate };
    }
  }
  return null;
}

const CHUNK_SIZE = 1024 * 1024;
const CHUNKED = 'wav-chunks-v1';
const PENDING = 'wav-pending';
const ABANDONED_AFTER_MS = 24 * 60 * 60 * 1000;

interface Manifest {
  format: typeof CHUNKED;
  id: string;
  name: string;
  size: number;
  finishedAt: number;
}

function isManifest(record: unknown): record is Manifest {
  if (!record || typeof record !== 'object') return false;
  const m = record as Manifest;
  return (
    m.format === CHUNKED &&
    typeof m.id === 'string' &&
    m.id.length > 0 &&
    validName(m.name) &&
    Number.isSafeInteger(m.size) &&
    m.size >= 44 &&
    m.size <= 0xffffffff + 8 &&
    Number.isFinite(m.finishedAt)
  );
}

function chunkRange(id: string) {
  return IDBKeyRange.bound([CHUNKED, id, 0], [CHUNKED, id, Number.MAX_SAFE_INTEGER]);
}

// Schedule IDB requests synchronously or in request callbacks. WebKit can close
// the transaction if control returns to the event loop to read a Blob.
type Guard = (callback: () => void) => () => void;
function write(db: IDBDatabase, schedule: (store: IDBObjectStore, guard: Guard) => void) {
  return new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(STORE, 'readwrite', { durability: 'strict' });
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      tx = db.transaction(STORE, 'readwrite');
    }
    let requestError: DOMException | null = null;
    tx.oncomplete = () => resolve();
    tx.onerror = (event) => {
      requestError ??= (event.target as IDBRequest)?.error;
    };
    tx.onabort = () =>
      reject(requestError || tx.error || Error('WAV recovery write was interrupted.'));
    const guard: Guard = (callback) => () => {
      try {
        callback();
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
    guard(() => schedule(tx.objectStore(STORE), guard))();
  });
}

function removeStaged(store: IDBObjectStore, id: string) {
  store.delete(chunkRange(id));
  store.delete([PENDING, id]);
}

function publish(db: IDBDatabase, value: Manifest | (SavedWav & { finishedAt: number })) {
  return write(db, (store, guard) => {
    const previous = store.get(KEY);
    const owner = isManifest(value) ? store.get([PENDING, value.id]) : null;
    // Both reads are on the same transaction and run in request order.
    const ready = owner || previous;
    ready.onsuccess = guard(() => {
      if (
        Number.isFinite(previous.result?.finishedAt) &&
        previous.result.finishedAt > value.finishedAt
      ) {
        if (isManifest(value)) removeStaged(store, value.id);
        return;
      }
      if (owner && owner.result === undefined)
        throw Error('WAV recovery staging expired before saving.');
      if (isManifest(previous.result)) store.delete(chunkRange(previous.result.id));
      store.put(value, KEY);
      if (isManifest(value)) store.delete([PENDING, value.id]);
    });
  });
}

// Crashed tabs can leave chunks without a published manifest. A live staging
// writer renews its timestamp each time a chunk lands. Only reap expired work.
function removeAbandoned(store: IDBObjectStore) {
  const threshold = Date.now() - ABANDONED_AFTER_MS;
  const cursor = store.openCursor(IDBKeyRange.bound([PENDING], [PENDING, []]));
  cursor.onsuccess = () => {
    const entry = cursor.result;
    if (!entry) return;
    if (typeof entry.value === 'number' && entry.value < threshold) {
      const [, id] = entry.key as string[];
      removeStaged(store, id);
    }
    entry.continue();
  };
}

async function stageBytes(db: IDBDatabase, take: SavedWav, finishedAt: number) {
  const id = crypto.randomUUID();
  const marker = [PENDING, id];
  try {
    await write(db, (store) => {
      removeAbandoned(store);
      store.put(Date.now(), marker);
    });
    for (let offset = 0; offset < take.blob.size; offset += CHUNK_SIZE) {
      const bytes = await take.blob.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
      await write(db, (store, guard) => {
        const owner = store.get(marker);
        owner.onsuccess = guard(() => {
          if (owner.result === undefined)
            throw Error('WAV recovery staging expired before saving.');
          store.put(bytes, [CHUNKED, id, offset / CHUNK_SIZE]);
          store.put(Date.now(), marker);
        });
      });
    }
    await publish(db, { format: CHUNKED, id, name: take.name, size: take.blob.size, finishedAt });
  } catch (error) {
    // Do not let a cleanup failure hide the real cause (e.g. exhausted quota).
    await write(db, (store) => removeStaged(store, id)).catch(() => {});
    throw error;
  }
}

export async function loadLastWav(): Promise<SavedWav | null> {
  const db = await openDatabase();
  try {
    const record = await new Promise<SavedWav | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      const request = store.get(KEY);
      let take: SavedWav | null = null;
      tx.oncomplete = () => resolve(take);
      tx.onabort = () => reject(tx.error || Error('Could not read the recovered WAV.'));
      request.onsuccess = () => {
        const value = request.result;
        if (!isManifest(value)) {
          if (value?.blob instanceof Blob && validName(value.name))
            take = { blob: value.blob, name: value.name };
          return;
        }
        // The manifest and its chunks share a single read snapshot, even if
        // another tab replaces the take during a long restore.
        const list = store.openCursor(chunkRange(value.id));
        const parts: Blob[] = [];
        let offset = 0;
        list.onsuccess = () => {
          const entry = list.result;
          if (!entry) {
            if (offset === value.size)
              take = { name: value.name, blob: new Blob(parts, { type: 'audio/wav' }) };
            return;
          }
          const bytes = entry.value;
          const index = (entry.key as IDBValidKey[])[2];
          if (
            !(bytes instanceof ArrayBuffer) ||
            offset >= value.size ||
            index !== parts.length ||
            bytes.byteLength !== Math.min(CHUNK_SIZE, value.size - offset)
          )
            return;
          parts.push(new Blob([bytes]));
          offset += bytes.byteLength;
          entry.continue();
        };
      };
    });
    return record && (await validWav(record)) ? record : null;
  } finally {
    db.close();
  }
}

// Finishes can arrive from different tabs. Compare the finish time in the
// transaction that swaps the visible take, after any slower work has completed.
let lastStarted = 0;
export async function storeLastWav(take: SavedWav): Promise<void> {
  const now = performance.timeOrigin + performance.now();
  const finishedAt = Math.max(Number.isFinite(now) ? now : Date.now(), lastStarted + 0.001);
  lastStarted = finishedAt;
  if (!(await validWav(take))) throw Error('The recording is not a readable WAV file.');
  const db = await openDatabase();
  try {
    try {
      await publish(db, { ...take, finishedAt });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (['QuotaExceededError', 'SecurityError', 'NotAllowedError'].includes(name)) throw error;
      // Some WebKit profiles allow IndexedDB but reject any object containing
      // a Blob. Read one bounded piece at a time outside an IDB transaction.
      await stageBytes(db, take, finishedAt);
    }
  } finally {
    db.close();
  }
}
