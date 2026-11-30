import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {
  COLLECTIONS_KEY,
  decodeCollections,
  readCollections,
  updateCollections,
  encodeCollections,
  mergeCollections,
  type ContentCollection,
} from '../src/model/collections';
const group = (
  id: string,
  name: string,
  members: ContentCollection['members'],
): ContentCollection => ({ id, name, members });
test('collections combine memberships by stable ID across renames and by matching names across devices', () => {
  const existing = [group('set1', 'Encore', ['sound:alpha'])];
  const input = [
    group('set1', 'Old Title', ['demo:alpha']),
    group('different', 'ENCORE', ['sound:beta']),
  ];
  const merged = mergeCollections(existing, decodeCollections(encodeCollections(input)));
  assert.deepEqual(merged, [group('set1', 'Encore', ['sound:alpha', 'demo:alpha', 'sound:beta'])]);
  assert.deepEqual(mergeCollections(merged, input), merged);
  assert.deepEqual(existing, [group('set1', 'Encore', ['sound:alpha'])]);
});
test('malformed and over-capacity imports preserve the current collection library', () => {
  const saved = [group('a', 'A', ['sound:x'])];
  for (const incoming of [
    [group('b', 'a', []), group('c', 'A', [])],
    [group('b', 'Bad', ['demo:x', 'demo:x'])],
    [group('b', 'Bad', ['demo:'] as ContentCollection['members'])],
    Array.from({ length: 64 }, (_, i) => group(String(i), 'New ' + i, [])),
  ])
    assert.throws(() => mergeCollections(saved, incoming));
  assert.deepEqual(saved, [group('a', 'A', ['sound:x'])]);
  assert.throws(() =>
    decodeCollections('{"format":"chromaforge.collections","version":3,"collections":[]}'),
  );
});

test('transactions adopt the v1 library once, serialize edits and roll back a cancelled write', async (t) => {
  const legacy = encodeCollections([group('set1', 'Set list', ['sound:original'])]);
  const notifications: number[] = [];
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const events = new EventTarget();
  events.addEventListener(COLLECTIONS_KEY, (event) => {
    notifications.push((event as CustomEvent).detail.revision);
  });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: events });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => key === COLLECTIONS_KEY ? legacy : null },
  });
  t.after(() => {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (oldStorage) Object.defineProperty(globalThis, 'localStorage', oldStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  assert.deepEqual(await readCollections(), decodeCollections(legacy));
  await Promise.all([
    updateCollections((rows) => rows.map((row) => ({ ...row, name: 'Friday show' }))),
    updateCollections((rows) => rows.map((row) => ({ ...row, members: [...row.members, 'demo:pulse'] }))),
    updateCollections((rows) => rows.map((row) => ({ ...row, members: [...row.members, 'sound:lead'] }))),
  ]);
  const stored = await readCollections();
  assert.equal(stored[0].name, 'Friday show');
  assert.deepEqual(new Set(stored[0].members), new Set(['sound:original', 'demo:pulse', 'sound:lead']));
  assert.deepEqual([...notifications].sort(), [1, 2, 3]);

  // The request is valid, but the storage transaction is cancelled before commit.
  const put = IDBObjectStore.prototype.put;
  t.mock.method(IDBObjectStore.prototype, 'put', function (this: IDBObjectStore, value: unknown, key: IDBValidKey) {
    const request = put.call(this, value, key);
    this.transaction.abort();
    return request;
  });
  await assert.rejects(updateCollections(() => []));
  assert.deepEqual(await readCollections(), stored);
  assert.equal(notifications.length, 3);
});
