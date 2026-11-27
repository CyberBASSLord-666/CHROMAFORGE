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

async function validWav(value: unknown): Promise<boolean> {
  if (!value || typeof value !== 'object') return false;
  const { blob, name } = value as SavedWav;
  if (
    !(blob instanceof Blob) ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 255 ||
    !/^.+\.wav$/iu.test(name) ||
    /[\\/\u0000-\u001f]/u.test(name)
  )
    return false;
  return (await readWavMetadata(blob)) !== null;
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

export async function loadLastWav(): Promise<SavedWav | null> {
  const db = await openDatabase();
  try {
    const record = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).get(KEY);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error || Error('Could not read the recovered WAV.'));
    });
    if (!(await validWav(record))) return null;
    const { blob, name } = record as SavedWav;
    return { blob, name };
  } finally {
    db.close();
  }
}

// Finishes can arrive from different tabs. An older take that was delayed by
// storage or header reads must not replace a later take that already committed.
let lastStarted = 0;
export async function storeLastWav(take: SavedWav): Promise<void> {
  const finishedAt = Math.max(performance.timeOrigin + performance.now(), lastStarted + 0.001);
  lastStarted = finishedAt;
  const { blob, name } = take;
  if (!(await validWav({ blob, name }))) throw Error('The recording is not a readable WAV file.');
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite', { durability: 'strict' });
      const store = tx.objectStore(STORE),
        previous = store.get(KEY);
      tx.oncomplete = () => resolve();
      tx.onabort = () =>
        reject(tx.error || Error('Could not store the latest WAV on this device.'));
      previous.onsuccess = () => {
        if (Number.isFinite(previous.result?.finishedAt) && previous.result.finishedAt > finishedAt)
          return;
        try {
          store.put({ blob, name, finishedAt }, KEY);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
    });
  } finally {
    db.close();
  }
}
