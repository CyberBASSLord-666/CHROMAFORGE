import { exportProject, parseProject, type Project } from '../model';
import { newId } from '../model/types';

const PREFIX = 'chromaforge.session.v1.',
  LAST = 'chromaforge.last-session',
  TAB_SESSION = 'chromaforge.draft-session.v1';
export interface SessionEntry {
  id: string;
  name: string;
  time: number;
}
export interface LoadedSession {
  id: string;
  project: Project;
  recoveryMessage?: string;
}
export function listSessions(): SessionEntry[] {
  const entries: SessionEntry[] = [];
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(PREFIX)) continue;
    try {
      const data = JSON.parse(localStorage.getItem(key)!);
      const name =
        data?.backend === 'indexeddb-v1' ? data.name : data?.project?.name;
      if (typeof name === 'string' && Number.isFinite(data.time))
        entries.push({ id: key.slice(PREFIX.length), name, time: data.time });
    } catch {
      /* A damaged entry does not hide other sessions. */
    }
  }
  return entries.sort((a, b) => b.time - a.time);
}
export function readSession(id: string) {
  const raw = localStorage.getItem(PREFIX + id);
  if (!raw) throw Error('This session is no longer saved on this device.');
  return parseProject(JSON.parse(raw).project);
}
export function lastSession(): LoadedSession | null {
  const selected = localStorage.getItem(LAST);
  if (selected === '') return null; // The musician explicitly opened a new, unsaved session.
  if (selected) {
    try {
      return { id: selected, project: readSession(selected) };
    } catch {
      // The index may refer to a removed or damaged record. The other saves are independent.
    }
  }
  const candidates = listSessions();
  for (const { id } of candidates) {
    if (id === selected) continue;
    try {
      const project = readSession(id);
      return selected
        ? {
            id,
            project,
            recoveryMessage:
              'The previous session was unavailable. Restored “' +
              project.name +
              '”.',
          }
        : { id, project };
    } catch {
      // A valid envelope can still contain an unsupported or damaged project.
    }
  }
  if (selected || candidates.length)
    throw Error('No readable saved session was available to restore.');
  return null;
}
function tabSessionId(): string | null {
  try {
    return sessionStorage.getItem(TAB_SESSION);
  } catch {
    return null;
  }
}
export function initialDraftSessionId(): string {
  return tabSessionId() || newId();
}
export function rememberDraftSession(id: string) {
  try {
    sessionStorage.setItem(TAB_SESSION, id);
  } catch {
    /* Cross-tab draft discovery remains available. */
  }
}
export function rememberSession(id: string | null): void {
  if (id !== null && !id.trim()) throw Error('Invalid session ID');
  localStorage.setItem(LAST, id ?? '');
  rememberDraftSession(id ?? '');
}
export function storeSession(project: Project, id: string) {
  if (!id.trim()) throw Error('Invalid session ID');
  // exportProject has already validated and encoded this value. Embed the JSON
  // directly to avoid reparsing and re-encoding every note in a long take.
  const value = exportProject(project);
  writeInline(id, value);
}
function writeInline(id: string, value: string, select = true) {
  localStorage.setItem(
    PREFIX + id,
    '{"time":' + Date.now() + ',"project":' + value + '}',
  );
  if (select) selectAfterWrite(id);
}
function selectAfterWrite(id: string) {
  try {
    rememberSession(id);
  } catch {
    // The project write succeeded. If the index could not be replaced (e.g. quota),
    // remove its stale value so startup falls back to the latest readable session.
    try {
      localStorage.removeItem(LAST);
    } catch {
      /* Storage became unavailable. */
    }
  }
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function fileStem(name: string) {
  return (
    name
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'Chromaforge'
  );
}

// Large payloads use immutable keys. A small local index switches revisions
// only once the write transaction has durably completed.
export const LARGE_PROJECT_BYTES = 1024 * 1024;
const DB_NAME = 'chromaforge-projects',
  PAYLOADS = 'revisions';
interface DiskIndex {
  backend: 'indexeddb-v1';
  name: string;
  time: number;
  revision: string;
  previous?: string;
}
function pointer(raw: string | null): DiskIndex | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (
      v?.backend !== 'indexeddb-v1' ||
      typeof v.revision !== 'string' ||
      !v.revision ||
      typeof v.name !== 'string'
    )
      return null;
    return v;
  } catch {
    return null;
  }
}
function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(Error('Large project storage is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    let cancelled = false;
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(PAYLOADS))
        req.result.createObjectStore(PAYLOADS);
    };
    req.onerror = () =>
      reject(req.error || Error('Could not open project storage.'));
    req.onblocked = () => {
      cancelled = true;
      reject(
        Error('Close other CHROMAFORGE tabs to upgrade local project storage.'),
      );
    };
    req.onsuccess = () => {
      const db = req.result;
      if (cancelled) db.close();
      else {
        db.onversionchange = () => db.close();
        resolve(db);
      }
    };
  });
}
async function transact<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDB();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(PAYLOADS, mode, {
        durability: mode === 'readwrite' ? 'strict' : 'default',
      });
      const req = operation(tx.objectStore(PAYLOADS));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () =>
        reject(
          tx.error ||
            req.error ||
            Error('The project storage transaction was interrupted.'),
        );
    });
  } finally {
    db.close();
  }
}
// Immutable revisions also hold larger preset shelves. The caller commits a
// small local index only after the payload transaction succeeds.
export { transact as transactRevision };
const revKey = (id: string, revision: string) => JSON.stringify([id, revision]);
function forget(id: string, revision: unknown) {
  if (typeof revision === 'string')
    void transact('readwrite', (store) =>
      store.delete(revKey(id, revision)),
    ).catch(() => {});
}

export async function storeSessionAsync(
  project: Project,
  id: string,
  select: () => boolean = () => true,
): Promise<void> {
  if (!id.trim()) throw Error('Invalid session ID');
  const value = exportProject(project);
  // Serializing the metadata switch also orders same-origin writers from other tabs.
  async function write() {
    const old = pointer(localStorage.getItem(PREFIX + id));
    if (new Blob([value]).size <= LARGE_PROJECT_BYTES) {
      writeInline(id, value, select());
      if (old) {
        forget(id, old.revision);
        forget(id, old.previous);
      }
      return;
    }
    const revision = newId();
    await transact('readwrite', (store) =>
      store.add(value, revKey(id, revision)),
    );
    // Read after the asynchronous transaction in case Web Locks are unavailable.
    let obsolete: DiskIndex | null;
    try {
      obsolete = pointer(localStorage.getItem(PREFIX + id));
      const next: DiskIndex = {
        backend: 'indexeddb-v1',
        name: project.name,
        time: Date.now(),
        revision,
      };
      if (obsolete) next.previous = obsolete.revision;
      localStorage.setItem(PREFIX + id, JSON.stringify(next));
    } catch (error) {
      forget(id, revision);
      throw error;
    }
    if (select()) selectAfterWrite(id);
    if (obsolete) forget(id, obsolete.previous);
  }
  if (globalThis.navigator?.locks)
    await navigator.locks.request('chromaforge.save.' + id, write);
  else await write();
}

async function loadRevision(id: string): Promise<LoadedSession> {
  const raw = localStorage.getItem(PREFIX + id);
  const entry = pointer(raw);
  if (!entry) return { id, project: readSession(id) };
  const read = async (revision: string) => {
    const bytes: unknown = await transact('readonly', (store) =>
      store.get(revKey(id, revision)),
    );
    if (typeof bytes !== 'string')
      throw Error('Saved audio or project data is missing.');
    return parseProject(bytes);
  };
  try {
    return { id, project: await read(entry.revision) };
  } catch (error) {
    // If the index changed while the payload was being read, try the newly committed record.
    const current = localStorage.getItem(PREFIX + id);
    if (current !== raw) {
      const next = pointer(current);
      return {
        id,
        project: next ? await read(next.revision) : readSession(id),
      };
    }
    if (entry.previous) {
      try {
        return {
          id,
          project: await read(entry.previous),
          recoveryMessage:
            'The newest project revision was unreadable. Restored the previous saved revision.',
        };
      } catch {
        /* Try another independently saved session at startup. */
      }
    }
    throw error;
  }
}
export async function readSessionAsync(
  id: string,
  onRecovery?: (message: string) => void,
): Promise<Project> {
  const loaded = await loadRevision(id);
  if (loaded.recoveryMessage) onRecovery?.(loaded.recoveryMessage);
  return loaded.project;
}
export async function lastSessionAsync(): Promise<LoadedSession | null> {
  // Existing tabs return to their own working session. Fresh tabs pick up the last
  // selected named save. An anonymous tab can still choose its recovery draft.
  const tabId = tabSessionId();
  const selected =
    tabId === null
      ? localStorage.getItem(LAST)
      : tabId && localStorage.getItem(PREFIX + tabId) !== null
        ? tabId
        : '';
  if (selected === '') return null;
  if (selected) {
    try {
      return await loadRevision(selected);
    } catch {
      /* Fall through to other sessions. */
    }
  }
  const candidates = listSessions();
  for (const { id } of candidates) {
    if (id === selected) continue;
    try {
      const result = await loadRevision(id);
      if (selected)
        result.recoveryMessage =
          'The previous session was unavailable. Restored “' +
          result.project.name +
          '”.';
      return result;
    } catch {
      /* An independent session can remain readable. */
    }
  }
  if (selected || candidates.length)
    throw Error('No readable saved session was available to restore.');
  return null;
}
