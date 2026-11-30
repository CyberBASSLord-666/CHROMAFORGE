import { newId } from '../model/types';
import { readWavMetadata } from '../audio/wavInfo';
export { readWavMetadata };
export interface SavedWav {
  blob: Blob;
  name: string;
  id?: string;
}
export type RecordingSource =
  | 'Live performance'
  | 'Studio export'
  | 'Timeline export'
  | 'Recovered WAV';
export interface RecordingEntry {
  id: string;
  collectionId?: string; // The original v1 shelf reused one local key across all browsers.
  name: string;
  finishedAt: number;
  size: number;
  source: RecordingSource;
  project: string;
  audio: Awaited<ReturnType<typeof readWavMetadata>>;
}

const DATABASE = 'chromaforge-wav-recovery';
const STORE = 'exports';
const CATALOG = 'recordings';
const LEGACY_ID = 'legacy-latest';
export const RECORDING_LIMIT = 256;

// IndexedDB errors may come from a different browser realm or an embedding host.
function failureName(value: unknown) {
  return value && typeof value === 'object' && 'name' in value && typeof value.name === 'string'
    ? value.name
    : '';
}
export function wavStorageError(value: unknown) {
  if (failureName(value) === 'QuotaExceededError')
    return 'Browser storage is full. Download this take, or delete an older recording and retry saving.';
  return value &&
    typeof value === 'object' &&
    'message' in value &&
    typeof value.message === 'string'
    ? value.message
    : String(value);
}

export function validRecordingName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.length <= 255 &&
    /^.+\.wav$/iu.test(name) &&
    !/[\\/\u0000-\u001f]/u.test(name)
  );
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) throw Error('WAV recovery storage is unavailable in this browser.');
    const request = indexedDB.open(DATABASE, 2);
    let blocked = false;
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (event.oldVersion < 1) db.createObjectStore(STORE);
      const catalog = db.createObjectStore(CATALOG, { keyPath: 'id' });
      catalog.createIndex('finished', ['finishedAt', 'id']);
      if (event.oldVersion === 1) {
        const legacy = request.transaction!.objectStore(STORE).get('latest');
        legacy.onsuccess = () => {
          const value = legacy.result;
          const size = isManifest(value) ? value.size : value?.blob?.size;
          if (!validRecordingName(value?.name) || !Number.isSafeInteger(size) || size < 44) return;
          // Keep the old payload and its chunk generation in place, even on a full disk.
          catalog.put({
            id: LEGACY_ID,
            collectionId: newId(),
            name: value.name,
            size,
            project: '',
            source: 'Recovered WAV',
            finishedAt: Number.isFinite(value.finishedAt) ? value.finishedAt : 0,
            audio: null,
          } satisfies RecordingEntry);
        };
      }
    };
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

function payloadKey(id: string) {
  return id === LEGACY_ID ? 'latest' : ['wav-file', id];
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
    validRecordingName(m.name) &&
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
function write(
  db: IDBDatabase,
  schedule: (store: IDBObjectStore, guard: Guard, catalog: IDBObjectStore) => void,
) {
  return new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction([STORE, CATALOG], 'readwrite', { durability: 'strict' });
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      tx = db.transaction([STORE, CATALOG], 'readwrite');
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
    guard(() => schedule(tx.objectStore(STORE), guard, tx.objectStore(CATALOG)))();
  });
}

function removeStaged(store: IDBObjectStore, id: string) {
  store.delete(chunkRange(id));
  store.delete([PENDING, id]);
}

class ShelfFull extends Error {
  constructor() {
    super('Recordings is full. Download and delete a saved take, then retry saving this WAV.');
  }
}
function publish(db: IDBDatabase, entry: RecordingEntry, value: Manifest | { blob: Blob }) {
  return write(db, (store, guard, catalog) => {
    const count = catalog.count();
    const owner = isManifest(value) ? store.get([PENDING, value.id]) : null;
    (owner || count).onsuccess = guard(() => {
      if (count.result >= RECORDING_LIMIT) throw new ShelfFull();
      if (owner && owner.result === undefined)
        throw Error('WAV recovery staging expired before saving.');
      store.put(value, payloadKey(entry.id));
      catalog.add(entry);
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

async function stageBytes(db: IDBDatabase, blob: Blob, entry: RecordingEntry) {
  const id = entry.id;
  const marker = [PENDING, id];
  // Reserve a unique staging generation before writing or cleaning up any bytes.
  await write(db, (store, guard, catalog) => {
    const existing = catalog.getKey(id);
    existing.onsuccess = guard(() => {
      if (existing.result !== undefined)
        throw Error('Recording ID already exists. Retry saving the WAV.');
      removeAbandoned(store);
      store.add(Date.now(), marker);
    });
  });
  try {
    for (let offset = 0; offset < blob.size; offset += CHUNK_SIZE) {
      const bytes = await blob.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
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
    await publish(db, entry, {
      format: CHUNKED,
      id,
      name: entry.name,
      size: blob.size,
      finishedAt: entry.finishedAt,
    });
  } catch (error) {
    // Do not let a cleanup failure hide the real cause (e.g. exhausted quota).
    await write(db, (store) => removeStaged(store, id)).catch(() => {});
    throw error;
  }
}

export function recordingIdentity(entry: RecordingEntry) {
  return entry.collectionId ?? (entry.id === LEGACY_ID ? undefined : entry.id);
}

export async function listRecordings(): Promise<RecordingEntry[]> {
  const db = await openDatabase();
  try {
    const entries = await new Promise<RecordingEntry[]>((resolve, reject) => {
      const tx = db.transaction(CATALOG, 'readonly');
      const rows = tx.objectStore(CATALOG).index('finished').getAll();
      tx.oncomplete = () => resolve(rows.result.reverse());
      tx.onabort = () => reject(tx.error || Error('Could not read the recordings list.'));
    });
    const legacy = entries.find((row) => row.id === LEGACY_ID && !row.collectionId);
    if (legacy) {
      // Older v2 shelves retained the original singleton key. Adopt a UUID before sharing
      // its assignments, and keep audio readable even when storage is read-only.
      let adopted: string | undefined;
      await write(db, (_store, guard, catalog) => {
        const get = catalog.get(LEGACY_ID);
        get.onsuccess = guard(() => {
          const current: RecordingEntry | undefined = get.result;
          if (!current) return;
          adopted = current.collectionId ?? newId();
          if (!current.collectionId) catalog.put({ ...current, collectionId: adopted });
        });
      }).then(() => { legacy.collectionId = adopted; }, () => {});
    }
    return entries;
  } finally {
    db.close();
  }
}

export async function loadRecording(id?: string): Promise<SavedWav | null> {
  const db = await openDatabase();
  try {
    let pendingDetails = false;
    const record = await new Promise<SavedWav | null>((resolve, reject) => {
      const tx = db.transaction([STORE, CATALOG], 'readonly');
      const catalog = tx.objectStore(CATALOG),
        store = tx.objectStore(STORE);
      let take: SavedWav | null = null;
      tx.oncomplete = () => resolve(take);
      tx.onabort = () => reject(tx.error || Error('Could not read the saved WAV.'));
      const lookup =
        id === undefined ? catalog.index('finished').openCursor(null, 'prev') : catalog.get(id);
      lookup.onsuccess = () => {
        const entry: RecordingEntry | undefined =
          id === undefined ? lookup.result?.value : lookup.result;
        if (!entry) return;
        pendingDetails = entry.id === LEGACY_ID && !entry.audio;
        const request = store.get(payloadKey(entry.id));
        request.onsuccess = () => {
          const value = request.result;
          if (!isManifest(value)) {
            if (value?.blob instanceof Blob && value.blob.size === entry.size)
              take = { id: entry.id, blob: value.blob, name: entry.name };
            return;
          }
          if (value.size !== entry.size || (entry.id !== LEGACY_ID && value.id !== entry.id))
            return;
          const list = store.openCursor(chunkRange(value.id));
          const parts: Blob[] = [];
          let offset = 0;
          list.onsuccess = () => {
            const item = list.result;
            if (!item) {
              if (offset === value.size && offset === entry.size)
                take = {
                  id: entry.id,
                  name: entry.name,
                  blob: new Blob(parts, { type: 'audio/wav' }),
                };
              return;
            }
            const bytes = item.value;
            if (
              !(bytes instanceof ArrayBuffer) ||
              offset >= value.size ||
              (item.key as IDBValidKey[])[2] !== parts.length ||
              bytes.byteLength !== Math.min(CHUNK_SIZE, value.size - offset)
            )
              return;
            parts.push(new Blob([bytes]));
            offset += bytes.byteLength;
            item.continue();
          };
        };
      };
    });
    if (!record || !validRecordingName(record.name)) return null;
    const audio = await readWavMetadata(record.blob);
    if (!audio) return null;
    if (pendingDetails) {
      // Populate metadata for a migrated take only when its audio is first opened.
      // Failure to write metadata must never prevent a musician downloading the file.
      await write(db, (_store, guard, catalog) => {
        const current = catalog.get(LEGACY_ID);
        current.onsuccess = guard(() => {
          if (current.result && !current.result.audio) catalog.put({ ...current.result, audio });
        });
      }).then(announceChange, () => {});
    }
    return record;
  } finally {
    db.close();
  }
}

export const loadLastWav = () => loadRecording();

export async function renameRecording(id: string, input: string) {
  const stem = input
    .trim()
    .replace(/\.wav$/iu, '')
    .trim();
  const name = stem + '.wav';
  if (!stem || !validRecordingName(name))
    throw Error('Enter a filename of up to 251 characters without slashes or control characters.');
  const db = await openDatabase();
  try {
    await write(db, (_store, guard, catalog) => {
      const current = catalog.get(id);
      current.onsuccess = guard(() => {
        if (!current.result) throw Error('This recording was removed in another tab.');
        catalog.put({ ...current.result, name });
      });
    });
  } finally {
    db.close();
  }
  announceChange();
  return name;
}

export async function deleteRecording(id: string) {
  const db = await openDatabase();
  try {
    await write(db, (store, guard, catalog) => {
      const key = payloadKey(id);
      if (id === LEGACY_ID) {
        const legacy = store.get(key);
        legacy.onsuccess = guard(() => {
          if (isManifest(legacy.result)) store.delete(chunkRange(legacy.result.id));
        });
      } else {
        store.delete(chunkRange(id));
      }
      store.delete(key);
      catalog.delete(id);
    });
    announceChange();
  } finally {
    db.close();
  }
}

// Order by the time the export finished, even if a larger, older take commits last.
let lastStarted = 0;
export async function storeLastWav(
  take: SavedWav,
  source: RecordingSource = 'Live performance',
  project = '',
  savedAt?: number,
): Promise<RecordingEntry> {
  const now = performance.timeOrigin + performance.now();
  const finishedAt =
    typeof savedAt === 'number' && Number.isFinite(savedAt)
      ? savedAt
      : Math.max(Number.isFinite(now) ? now : Date.now(), lastStarted + 0.001);
  lastStarted = Math.max(finishedAt, lastStarted);
  if (!validRecordingName(take.name) || !(take.blob instanceof Blob))
    throw Error('The recording is not a readable WAV file.');
  const audio = await readWavMetadata(take.blob);
  if (!audio) throw Error('The recording is not a readable WAV file.');
  const entry: RecordingEntry = {
    id: newId(),
    name: take.name,
    size: take.blob.size,
    audio,
    finishedAt,
    source,
    project,
  };
  return saveRecordingBytes(entry, take.blob);
}

// Insert only. The recording catalog's unique key prevents an imported take
// from replacing local audio, including when two tabs restore it concurrently.
export async function saveRecordingBytes(entry: RecordingEntry, blob: Blob) {
  const db = await openDatabase();
  try {
    try {
      await publish(db, entry, { blob });
    } catch (error) {
      if (
        error instanceof ShelfFull ||
        !['DataCloneError', 'UnknownError', 'ConstraintError'].includes(failureName(error))
      )
        throw error;
      // Nonpersistent WebKit profiles can require bounded byte storage.
      await stageBytes(db, blob, entry);
    }
    announceChange();
    return entry;
  } finally {
    db.close();
  }
}

const changeEvent = 'chromaforge-recordings-changed';
function announceChange() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(changeEvent));
  try {
    const channel = new BroadcastChannel(changeEvent);
    channel.postMessage('changed');
    channel.close();
  } catch {
    /* In restricted embeds, focus refreshes changes from other tabs. */
  }
}

export function watchRecordings(refresh: () => void) {
  window.addEventListener(changeEvent, refresh);
  window.addEventListener('focus', refresh);
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(changeEvent);
    channel.onmessage = refresh;
  } catch {
    /* Same-window updates still work. */
  }
  return () => {
    window.removeEventListener(changeEvent, refresh);
    window.removeEventListener('focus', refresh);
    channel?.close();
  };
}
