import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeCollections,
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
    decodeCollections('{"format":"chromaforge.collections","version":2,"collections":[]}'),
  );
});
