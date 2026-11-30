import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import {
  FACTORY_PRESETS,
  getPresetInfo,
  PRESET_LIBRARY_INFO,
  parsePatch,
  LEGACY_PROGRAMS,
} from '../src/model';
import {
  FACTORY_ENTRIES,
  readFavorites,
  searchLibrary,
  writeFavorite,
} from '../src/model/banks/search';
import { referenceLevel, registerPeak } from './preset-levels';

test('3,092 programs preserve all 3,089 earlier sounds byte for byte, including order', () => {
  assert.equal(LEGACY_PROGRAMS, 520);
  assert.equal(
    createHash('sha256')
      .update(JSON.stringify(FACTORY_PRESETS.slice(0, 520)))
      .digest('hex'),
    '0c9fd3063c2f1ccd0302248e3f6a8a44ed45948943be672988f080afbe6f7f1e',
  );
  assert.equal(
    createHash('sha256')
      .update(JSON.stringify(FACTORY_PRESETS.slice(0, 3080)))
      .digest('hex'),
    'f39248031a6b66e0593b8a6416f55f3b0537dd4481d67d54a1fdbb6227713167',
  );
  assert.equal(
    createHash('sha256')
      .update(JSON.stringify(FACTORY_PRESETS.slice(0, 3088)))
      .digest('hex'),
    'f4f886a0e2be6f3eb336d9369a5bcf3efcf7744dabe52dbb9629dc2f484d93ba',
  );
  assert.equal(
    createHash('sha256')
      .update(JSON.stringify(FACTORY_PRESETS.slice(0, 3089)))
      .digest('hex'),
    'ccf452844c4ead300de2024c9d31ee2aa66532e266c63082003227e989d59a51',
  );
  assert.equal(new Set(FACTORY_PRESETS.map((p) => p.id)).size, 3092);
  assert.equal(new Set(FACTORY_PRESETS.map((p) => p.name)).size, 3092);
  for (const p of FACTORY_PRESETS) assert.deepEqual(parsePatch(p), p, p.name);
});

test('the library exposes eight legacy series and 160 newly voiced families in sixteen playing styles', () => {
  assert.equal(PRESET_LIBRARY_INFO.total, 3092);
  assert.equal(PRESET_LIBRARY_INFO.families, 224);
  const families = new Map<string, Set<string>>();
  for (const p of FACTORY_PRESETS.slice(8, 520)) {
    const m = getPresetInfo(p.id)!;
    const family = families.get(m.family) ?? new Set();
    family.add(m.articulation);
    families.set(m.family, family);
  }
  assert.equal(families.size, 64);
  assert.ok([...families.values()].every((variants) => variants.size === 8));
  for (const pack of PRESET_LIBRARY_INFO.packs.slice(1, 9)) {
    assert.equal(searchLibrary(FACTORY_ENTRIES, '', pack, '').length, 64);
  }
  const newer = FACTORY_PRESETS.slice(520, 3080);
  const newFamilies = new Map<string, Set<string>>();
  for (const p of newer) {
    const m = getPresetInfo(p.id)!;
    const variants = newFamilies.get(m.family) ?? new Set();
    variants.add(m.articulation);
    newFamilies.set(m.family, variants);
    assert.ok(m.description.length > 32);
  }
  assert.equal(newFamilies.size, 160);
  assert.ok([...newFamilies.values()].every((s) => s.size === 16));
  for (const pack of PRESET_LIBRARY_INFO.packs.slice(9, 25))
    assert.equal(searchLibrary(FACTORY_ENTRIES, '', pack, '').length, 160);
  assert.ok(searchLibrary(FACTORY_ENTRIES, 'vocal', 'Human Air', 'Pad').length >= 48);
  assert.ok(newer.filter((p) => p.osc1 === 'fm' || p.osc2 === 'fm').length > 900);
  assert.ok(newer.filter((p) => p.osc1 === 'wavetable' || p.osc2 === 'wavetable').length > 200);
  assert.equal(searchLibrary(FACTORY_ENTRIES, 'waveguide', 'String Workshop', '').length, 8);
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

test('all 3,092 programs produce distinct finite render signatures and bounded pre-limiter peaks', () => {
  const signatures = new Map<number, string>();
  const levels: number[] = [];
  for (const p of FACTORY_PRESETS) {
    const { db, peak, signature } = referenceLevel(p);
    if (p.id.startsWith('factory-atelier-'))
      assert.ok(registerPeak(p) < 0.721, p.name + ' peak across registers');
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
