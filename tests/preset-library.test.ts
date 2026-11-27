import assert from 'node:assert/strict';
import test from 'node:test';
import { FACTORY_PRESETS, getPresetInfo, PRESET_LIBRARY_INFO } from '../src/model';
import {
  FACTORY_ENTRIES,
  readFavorites,
  searchLibrary,
  writeFavorite,
} from '../src/model/banks/search';
import { referenceLevel } from './preset-levels';

test('the eight expansion packs provide eight instrument families in eight distinct articulations each', () => {
  assert.equal(PRESET_LIBRARY_INFO.total, 520);
  assert.equal(PRESET_LIBRARY_INFO.families, 64);
  const families = new Map<string, Set<string>>();
  for (const p of FACTORY_PRESETS.slice(8)) {
    const m = getPresetInfo(p.id)!;
    const family = families.get(m.family) ?? new Set();
    family.add(m.articulation);
    families.set(m.family, family);
  }
  assert.equal(families.size, 64);
  assert.ok([...families.values()].every((variants) => variants.size === 8));
  for (const pack of PRESET_LIBRARY_INFO.packs.slice(1)) {
    assert.equal(searchLibrary(FACTORY_ENTRIES, '', pack, '').length, 64);
  }
  const leads = searchLibrary(FACTORY_ENTRIES, 'FESTIVAL flare', 'Mainstage', 'Lead');
  assert.ok(leads.length >= 2);
  assert.ok(leads.every((e) => e.info?.articulation === 'Unison flare'));
  assert.equal(searchLibrary(FACTORY_ENTRIES, 'unfindable glyph', '', '').length, 0);
});

test('stars persist per browser and sequential changes preserve other saved favorites', () => {
  let record: string | null = null;
  const disk = {
    getItem: () => record,
    setItem: (_: string, v: string) => {
      record = v;
    },
  };
  const [a, b] = FACTORY_PRESETS;
  writeFavorite(a.id, true, disk);
  writeFavorite(b.id, true, disk);
  assert.deepEqual(readFavorites(disk), new Set([a.id, b.id]));
  writeFavorite(a.id, false, disk);
  assert.deepEqual(readFavorites(disk), new Set([b.id]));
});

test('all 520 programs produce distinct finite render signatures and bounded pre-limiter peaks', () => {
  const signatures = new Map<number, string>();
  const levels: number[] = [];
  for (const p of FACTORY_PRESETS) {
    const { db, peak, signature } = referenceLevel(p);
    assert.ok(Number.isFinite(db) && db > -34 && db < -14, p.name + ' RMS ' + db);
    assert.ok(Number.isFinite(peak) && peak > 0.012 && peak < 0.7, p.name + ' peak ' + peak);
    assert.ok(
      !signatures.has(signature),
      p.name + ' duplicates the reference render of ' + signatures.get(signature),
    );
    signatures.set(signature, p.name);
    levels.push(db);
  }
  levels.sort((a, b) => a - b);
  assert.ok(
    levels[Math.floor(levels.length * 0.95)] - levels[Math.floor(levels.length * 0.05)] < 6,
    'central 90% strongest-window RMS spread',
  );
});
