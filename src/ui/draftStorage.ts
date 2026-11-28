import { collectProjectAudio } from '../studio/freeze';
import { MAX_SAMPLED_PROJECT_BYTES, newId, parseProject, type Project } from '../model';
import { LARGE_PROJECT_BYTES } from './Sessions';
export { initialDraftSessionId, rememberDraftSession } from './Sessions';

const DB = 'chromaforge-recovery',
  HEADS = 'drafts',
  BODIES = 'projects';
const PREFIX = 'chromaforge.draft.v1.';
type Backend = 'indexeddb' | 'local';
export interface DraftEntry {
  key: string;
  sessionId: string;
  name: string;
  time: number;
  revision: string;
  backend: Backend;
}
interface LocalRecord {
  entry: DraftEntry;
  json: string;
}
const compare = (a: DraftEntry, b: DraftEntry) =>
  a.time - b.time || a.revision.localeCompare(b.revision);
let lastStamp = 0;
export function draftEntry(sessionId: string, writer: string, name: string): DraftEntry {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return {
    key: JSON.stringify([sessionId, writer]),
    sessionId,
    name,
    time: lastStamp,
    revision: newId(),
    backend: 'indexeddb',
  };
}
function validEntry(v: unknown): v is DraftEntry {
  if (!v || typeof v !== 'object') return false;
  const p = v as DraftEntry;
  return (
    typeof p.key === 'string' &&
    typeof p.sessionId === 'string' &&
    typeof p.name === 'string' &&
    typeof p.revision === 'string' &&
    Number.isSafeInteger(p.time) &&
    ['indexeddb', 'local'].includes(p.backend)
  );
}
function localRecord(key: string): LocalRecord | null {
  const raw = localStorage.getItem(PREFIX + key);
  if (!raw) return null;
  const obj = JSON.parse(raw);
  if (!validEntry(obj?.entry) || obj.entry.key !== key || typeof obj.json !== 'string')
    throw Error('Damaged local draft');
  return obj;
}
function localEntries() {
  const result: DraftEntry[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    try {
      const record = localRecord(key.slice(PREFIX.length));
      if (record) result.push(record.entry);
    } catch {
      /* Independent records remain recoverable. */
    }
  }
  return result;
}
function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) throw Error('IndexedDB is unavailable.');
    const req = indexedDB.open(DB, 1);
    let blocked = false;
    req.onupgradeneeded = () => {
      req.result.createObjectStore(HEADS, { keyPath: 'key' });
      req.result.createObjectStore(BODIES);
    };
    req.onblocked = () => {
      blocked = true;
      reject(Error('Close older CHROMAFORGE tabs to open draft storage.'));
    };
    req.onerror = () => reject(req.error || Error('Could not open draft storage.'));
    req.onsuccess = () => {
      if (blocked) req.result.close();
      else {
        req.result.onversionchange = () => req.result.close();
        resolve(req.result);
      }
    };
  });
}
async function transaction<T>(
  mode: IDBTransactionMode,
  run: (tx: IDBTransaction, done: (value: T) => void, fail: (err: Error) => void) => void,
): Promise<T> {
  const db = await openDB();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction([HEADS, BODIES], mode, {
        durability: mode === 'readwrite' ? 'strict' : 'default',
      });
      let result: T, error: Error | undefined;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () =>
        reject(error || tx.error || Error('Draft storage transaction interrupted.'));
      try {
        run(
          tx,
          (value) => {
            result = value;
          },
          (err) => {
            error = err;
            tx.abort();
          },
        );
      } catch (e) {
        error = e instanceof Error ? e : Error(String(e));
        tx.abort();
      }
    });
  } finally {
    db.close();
  }
}
export async function listDrafts(): Promise<{ entries: DraftEntry[]; backend: Backend }> {
  const [indexed, local] = await Promise.allSettled([
    transaction<DraftEntry[]>('readonly', (tx, done) => {
      const req = tx.objectStore(HEADS).getAll();
      req.onsuccess = () => done(req.result.filter(validEntry));
    }),
    Promise.resolve().then(localEntries),
  ]);
  if (indexed.status === 'rejected' && local.status === 'rejected')
    throw Error('This browser blocked draft storage. Export your project to keep a copy.');
  const merged = new Map<string, DraftEntry>();
  for (const source of [indexed, local])
    if (source.status === 'fulfilled')
      for (const entry of source.value) {
        const prior = merged.get(entry.key);
        if (!prior || compare(entry, prior) > 0) merged.set(entry.key, entry);
      }
  return {
    entries: [...merged.values()].sort((a, b) => compare(b, a)),
    backend: indexed.status === 'fulfilled' ? 'indexeddb' : 'local',
  };
}
export function writeLocalDraft(entry: DraftEntry, json: string): DraftEntry {
  if (new Blob([json]).size > LARGE_PROJECT_BYTES)
    throw Error('This draft requires IndexedDB. Export the project to keep a copy.');
  const local: DraftEntry = { ...entry, backend: 'local' };
  const existing = localRecord(entry.key);
  if (existing && compare(existing.entry, entry) > 0) return local;
  localStorage.setItem(
    PREFIX + entry.key,
    JSON.stringify({ entry: local, json } satisfies LocalRecord),
  );
  return local;
}
function clearLocalThrough(entry: DraftEntry) {
  const record = localRecord(entry.key);
  if (record && compare(record.entry, entry) <= 0) localStorage.removeItem(PREFIX + entry.key);
}
export async function writeDraft(entry: DraftEntry, json: string): Promise<DraftEntry> {
  if (new Blob([json]).size > MAX_SAMPLED_PROJECT_BYTES)
    throw Error('Draft exceeds the project size limit. Reduce the project or export its parts.');
  try {
    await transaction<void>('readwrite', (tx) => {
      tx.objectStore(BODIES).put(json, entry.key);
      tx.objectStore(HEADS).put(entry);
    });
  } catch (indexedError) {
    try {
      return writeLocalDraft(entry, json);
    } catch (localError) {
      const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
      throw Error(
        'Could not checkpoint this draft. ' +
          why(indexedError) +
          ' ' +
          why(localError) +
          ' Export the project to keep a copy.',
      );
    }
  }
  try {
    clearLocalThrough(entry);
  } catch {
    /* IndexedDB committed even if localStorage is blocked. */
  }
  return entry;
}
export class DraftChanged extends Error {
  constructor() {
    super('This draft changed in another tab. Refresh the draft list and try again.');
  }
}
const changed = () => new DraftChanged();
export async function readDraft(entry: DraftEntry): Promise<Project> {
  let json: unknown;
  if (entry.backend === 'local') {
    const indexed = await transaction<unknown>('readonly', (tx, done) => {
      const req = tx.objectStore(HEADS).get(entry.key);
      req.onsuccess = () => done(req.result);
    }).catch(() => null);
    if (validEntry(indexed) && compare(indexed, entry) > 0) throw changed();
    const record = localRecord(entry.key);
    if (record?.entry.revision !== entry.revision) throw changed();
    json = record.json;
  } else {
    let fallback: LocalRecord | null = null;
    try {
      fallback = localRecord(entry.key);
    } catch {
      /* Independent IDB record is still valid. */
    }
    if (fallback && compare(fallback.entry, entry) > 0) throw changed();
    json = await transaction<unknown>('readonly', (tx, done, fail) => {
      const head = tx.objectStore(HEADS).get(entry.key);
      head.onsuccess = () => {
        if (head.result?.revision !== entry.revision) fail(changed());
        else {
          const body = tx.objectStore(BODIES).get(entry.key);
          body.onsuccess = () => done(body.result);
        }
      };
    });
  }
  if (typeof json !== 'string') throw Error('The draft body is missing.');
  const project = parseProject(json);
  const assets = collectProjectAudio(project);
  if (assets.length) {
    const { checkProjectAssets } = await import('../timeline/assets');
    await checkProjectAssets(assets);
  }
  return project;
}
export async function removeDraft(entry: DraftEntry): Promise<void> {
  // A different writer may have updated this exact branch since the list was opened.
  // Remove older fallback copies together, without touching any newer revision.
  try {
    await transaction<void>('readwrite', (tx, _done, fail) => {
      const heads = tx.objectStore(HEADS),
        req = heads.get(entry.key);
      req.onsuccess = () => {
        if (!validEntry(req.result)) return;
        if (compare(req.result, entry) > 0) {
          fail(changed());
          return;
        }
        heads.delete(entry.key);
        tx.objectStore(BODIES).delete(entry.key);
      };
    });
  } catch (e) {
    if (entry.backend === 'indexeddb' || e instanceof DraftChanged) throw e;
  }
  try {
    const current = localRecord(entry.key);
    if (current && compare(current.entry, entry) > 0) throw changed();
    clearLocalThrough(entry);
  } catch (e) {
    if (entry.backend === 'local' || e instanceof DraftChanged) throw e;
  }
}
