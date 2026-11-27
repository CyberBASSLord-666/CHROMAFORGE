import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { demoSongs } from '../src/studio/demoCatalog';
import { readMidi } from '../src/composer/midiImport';
import { previewMidiSong, buildStudioSong } from '../src/composer/songImport';
const legacyHash: Record<string, string> = {
  'midnight-switchboard': '1249260ce607dd9d98af7ef509767af38ecf2979a0449a5155a30cba443530fa',
  'glass-voltage': '69f40cd07c9c181c8228ab60d7b7d015bdece1cb2a3ffe1fb1095a9b7011a4c2',
};
test('all bundled song bytes form distinct editable multitrack scores with matched note releases and named sections', async () => {
  const hashes = new Set<string>();
  for (const demo of demoSongs) {
    const bytes = await readFile(
      new URL('../public/examples/' + demo.id + '.mid', import.meta.url),
    );
    const hash = createHash('sha256').update(bytes).digest('hex');
    hashes.add(hash);
    if (legacyHash[demo.id]) assert.equal(hash, legacyHash[demo.id]);
    const score = readMidi(bytes),
      p = previewMidiSong(bytes);
    assert.equal(p.parts.length, demo.trackCount);
    assert.ok(p.parts.length >= 3);
    assert.equal(demo.sections.length, demo.sectionBeats.length);
    assert.ok(demo.sections.length >= 3);
    for (const section of demo.sections) assert.ok(bytes.includes(Buffer.from(section)), section);
    for (const part of score.parts) {
      const held = new Set<number>();
      for (const e of part.messages) {
        if (e.kind === 9 && e.b > 0) {
          assert.ok(!held.has(e.a), part.name + ' overlaps at ' + e.beat);
          held.add(e.a);
        } else if (e.kind === 8 || (e.kind === 9 && e.b === 0)) {
          assert.ok(held.delete(e.a), part.name + ' unmatched release');
        }
      }
      assert.equal(held.size, 0);
    }
    const { studio } = buildStudioSong(
      p,
      p.parts.map(({ id, kind, patchId }) => ({ id, kind, patchId })),
      p.tempo,
    );
    assert.equal(studio.tracks.length, demo.trackCount);
    assert.ok(studio.arrangement.length >= 2);
  }
  assert.ok(hashes.size >= 12);
  assert.equal(hashes.size, demoSongs.length);
});
