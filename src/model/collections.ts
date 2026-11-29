export type CollectionKind = 'sound' | 'demo';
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
        !/^(?:sound|demo):\S/u.test(member) ||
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
  if (parsed?.format !== format || parsed?.version !== 1)
    throw Error('Choose a CHROMAFORGE collections file (version 1).');
  return validated(parsed.collections);
}
export function encodeCollections(rows: ContentCollection[]) {
  const raw = JSON.stringify({ format, version: 1, collections: validated(rows) });
  if (new Blob([raw]).size > MAX_COLLECTION_BYTES)
    throw Error('Collections files must fit within 3 MiB.');
  return raw;
}
export function readCollections(): ContentCollection[] {
  const raw = localStorage.getItem(COLLECTIONS_KEY);
  return raw === null ? [] : decodeCollections(raw);
}
export async function updateCollections(
  change: (rows: ContentCollection[]) => ContentCollection[],
) {
  const write = () => {
    const next = change(readCollections());
    localStorage.setItem(COLLECTIONS_KEY, encodeCollections(next));
    window.dispatchEvent(new Event(COLLECTIONS_KEY));
    return next;
  };
  return navigator.locks ? navigator.locks.request(COLLECTIONS_KEY, write) : write();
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
