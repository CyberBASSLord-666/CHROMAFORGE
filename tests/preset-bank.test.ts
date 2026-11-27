import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { FACTORY_PRESETS } from '../src/model/presets';
import { encodeBank, readBank, mergeBank } from '../src/design/presetBank';
import { FACTORY_ENTRIES, searchLibrary } from '../src/model/banks/search';

const p = { ...FACTORY_PRESETS[0], id: 'user-a', name: 'A sound' };
test('a versioned preset bank round trips and keeps conflicting programs on repeat import', async () => {
  const incoming = await readBank(encodeBank([p]));
  assert.equal(incoming[0].name, p.name);
  const edited = { ...p, noise: 0.99 };
  const merged = mergeBank([edited], incoming);
  assert.equal(merged.added, 1);
  assert.equal(merged.duplicates, 0);
  assert.equal(merged.patches[0].noise, 0.99);
  assert.equal(merged.patches[1].name, 'A sound (import 2)');
  assert.notEqual(merged.patches[0].id, merged.patches[1].id);
  assert.deepEqual(mergeBank(merged.patches, incoming), {
    patches: merged.patches,
    added: 0,
    duplicates: 1,
  });
});
test('invalid, oversized and over-capacity banks cannot partially change the existing shelf', async () => {
  await assert.rejects(() => readBank(new Blob([new Uint8Array(16 * 1024 * 1024 + 1)])));
  await assert.rejects(() =>
    readBank(
      new Blob([JSON.stringify({ format: 'chromaforge.preset-bank', version: 2, patches: [p] })]),
    ),
  );
  await assert.rejects(() =>
    readBank(
      new Blob([
        JSON.stringify({
          format: 'chromaforge.preset-bank',
          version: 1,
          patches: [p, { ...p, id: 'user-b', release: -100 }],
        }),
      ]),
    ),
  );
  const full = Array.from({ length: 255 }, (_, i) => ({
    ...p,
    id: 'user-' + i,
    name: 'Voice ' + i,
  }));
  assert.throws(() => mergeBank(full, [p, { ...p, id: 'user-b', name: 'Another' }]));
  assert.equal(full.length, 255);
});
test('catalog search ranks exact and partial names ahead of descriptive matches, supporting typographic separators', () => {
  const term = 'Cobalt Stack · Unison flare';
  assert.equal(
    searchLibrary(FACTORY_ENTRIES, 'CoBaLT—stack, UNISON-flare', '', '')[0].patch.name,
    term,
  );
  assert.equal(
    searchLibrary(FACTORY_ENTRIES, 'Cobalt Stack', '', '')[0].patch.name,
    'Cobalt Stack',
  );
});
