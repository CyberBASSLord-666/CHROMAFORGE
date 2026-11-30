export type CollectionKind = 'sound' | 'demo' | 'recording';
export type CollectionMember = `${CollectionKind}:${string}`;
export interface ContentCollection {
  id: string;
  name: string;
  members: CollectionMember[];
}

export const COLLECTIONS_KEY = 'chromaforge.content-collections.v1';
const format = 'chromaforge.collections';
const maxCollections = 64;
const maxAssignments = 16384;
export const MAX_COLLECTION_BYTES = 3 * 1024 * 1024;

export function collectionMember(kind: CollectionKind, id: string): CollectionMember {
  return `${kind}:${id}`;
}
function folded(name: string) {
  return name.normalize('NFKC').toLowerCase();
}
function validText(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= max &&
    value === value.trim() &&
    !/[\u0000-\u001f\u007f]/u.test(value)
  );
}
function validated(input: unknown): ContentCollection[] {
  if (!Array.isArray(input) || input.length > maxCollections)
    throw Error('A library can hold up to 64 collections.');
  const ids = new Set<string>(),
    names = new Set<string>();
  let assignments = 0;
  return input.map((row) => {
    if (!row || !validText(row.id, 96) || !validText(row.name, 64))
      throw Error('Use a collection name of 1–64 characters and a valid collection ID.');
    if (ids.has(row.id) || names.has(folded(row.name)))
      throw Error('Each collection needs a unique name and ID.');
    ids.add(row.id);
    names.add(folded(row.name));
    if (!Array.isArray(row.members) || (assignments += row.members.length) > maxAssignments)
      throw Error('A library can hold up to 16,384 item assignments.');
    const keys = new Set<CollectionMember>();
    for (const member of row.members) {
      if (
        !validText(member, 102) ||
        !/^(?:sound|demo|recording):\S/u.test(member) ||
        keys.has(member as CollectionMember)
      )
        throw Error('The collections file contains an invalid or repeated item.');
      keys.add(member as CollectionMember);
    }
    return { id: row.id, name: row.name, members: [...keys] };
  });
}
export function decodeCollections(raw: string): ContentCollection[] {
  if (raw.length > MAX_COLLECTION_BYTES) throw Error('Collections files must fit within 3 MiB.');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw Error('The collections file contains unreadable JSON.');
  }
  if (parsed?.format !== format || ![1, 2].includes(parsed?.version))
    throw Error('Choose a CHROMAFORGE collections file (version 1 or 2).');
  const rows = validated(parsed.collections);
  if (parsed.version === 1 && collectionVersion(rows) > 1)
    throw Error('Recording assignments require collections version 2.');
  return rows;
}
function collectionVersion(rows: ContentCollection[]) {
  return rows.some((row) => row.members.some((key) => key.startsWith('recording:'))) ? 2 : 1;
}
export function encodeCollections(rows: ContentCollection[]) {
  const collections = validated(rows);
  const raw = JSON.stringify({ format, version: collectionVersion(collections), collections });
  if (new Blob([raw]).size > MAX_COLLECTION_BYTES)
    throw Error('Collections files must fit within 3 MiB.');
  return raw;
}
const databaseName = 'chromaforge-content-collections';
const storeName = 'library';
const changedKey = COLLECTIONS_KEY + '.changed';
interface CollectionSnapshot {
  revision: number;
  rows: ContentCollection[];
}

type CollectionChange = (rows: ContentCollection[]) => ContentCollection[];

// Read and replace the entire library inside the same transaction. A Web Lock
// cannot make localStorage snapshots in different renderer processes coherent.
function transaction(change?: CollectionChange): Promise<CollectionSnapshot> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') throw Error('Collection storage is unavailable in this browser.');
    const open = indexedDB.open(databaseName, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(storeName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = () => db.close();
      let tx: IDBTransaction;
      try {
        tx = db.transaction(storeName, change ? 'readwrite' : 'readonly');
      } catch (error) {
        db.close();
        reject(error);
        return;
      }
      const store = tx.objectStore(storeName);
      let snapshot: CollectionSnapshot;
      let failure: unknown;
      const get = store.get('current');
      get.onsuccess = () => {
        try {
          const saved = get.result as { revision: number; raw: string } | undefined;
          // Leave the older format intact. The first successful edit adopts it.
          const raw = saved ? saved.raw : localStorage.getItem(COLLECTIONS_KEY);
          const rows = raw === null ? [] : decodeCollections(raw);
          const revision = saved?.revision ?? 0;
          if (change) {
            snapshot = { rows: change(rows), revision: revision + 1 };
            store.put({ revision: snapshot.revision, raw: encodeCollections(snapshot.rows) }, 'current');
          } else {
            snapshot = { rows, revision };
          }
        } catch (err) {
          failure = err;
          tx.abort();
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(snapshot);
      };
      tx.onabort = () => {
        db.close();
        reject(failure ?? tx.error ?? Error('The collections transaction was interrupted.'));
      };
    };
  });
}

export async function readCollections(): Promise<ContentCollection[]> {
  return (await transaction()).rows;
}

function openChannel() {
  try {
    return typeof BroadcastChannel === 'function' ? new BroadcastChannel(COLLECTIONS_KEY) : null;
  } catch {
    return null;
  }
}

export async function updateCollections(change: CollectionChange) {
  const saved = await transaction(change);
  window.dispatchEvent(new CustomEvent(COLLECTIONS_KEY, { detail: saved }));
  const channel = openChannel();
  if (channel) {
    try {
      channel.postMessage(saved.revision);
      return saved.rows;
    } catch {
      // The commit succeeded; try the storage-event notification below.
    } finally {
      channel.close();
    }
  }
  // Only the notification uses localStorage. Other tabs always read IndexedDB.
  try {
    localStorage.setItem(changedKey, String(saved.revision));
  } catch {
    // When notifications are unavailable, returning to the tab also refreshes it.
  }
  return saved.rows;
}

export function watchCollections(
  onRows: (rows: ContentCollection[]) => void,
  onError: (error: unknown) => void,
) {
  let active = true;
  let revision = -1;
  let requested = 0;
  function apply(snapshot: CollectionSnapshot) {
    if (active && snapshot.revision >= revision) {
      revision = snapshot.revision;
      onRows(snapshot.rows);
    }
  }
  async function refresh() {
    const sequence = ++requested, atStart = revision;
    try {
      const snapshot = await transaction();
      if (sequence === requested) apply(snapshot);
    } catch (err) {
      if (active && sequence === requested && atStart === revision) onError(err);
    }
  }
  const local = (event: Event) => apply((event as CustomEvent<CollectionSnapshot>).detail);
  const storage = (event: StorageEvent) => {
    if (!event.key || event.key === COLLECTIONS_KEY || event.key === changedKey) void refresh();
  };
  const channel = openChannel();
  if (channel) channel.onmessage = refresh;
  window.addEventListener(COLLECTIONS_KEY, local);
  window.addEventListener('storage', storage);
  window.addEventListener('focus', refresh);
  void refresh();
  return () => {
    active = false;
    channel?.close();
    window.removeEventListener(COLLECTIONS_KEY, local);
    window.removeEventListener('storage', storage);
    window.removeEventListener('focus', refresh);
  };
}
// Stable IDs follow a collection through renames; independently created names combine their memberships.
export function mergeCollections(current: ContentCollection[], incoming: ContentCollection[]) {
  const next = validated(current);
  for (const row of validated(incoming)) {
    const existing =
      next.find((c) => c.id === row.id) ?? next.find((c) => folded(c.name) === folded(row.name));
    if (existing) existing.members = [...new Set([...existing.members, ...row.members])];
    else next.push(row);
  }
  return validated(next);
}
