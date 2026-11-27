import { strict as assert } from 'node:assert';
import test from 'node:test';
import { FACTORY_PRESETS } from '../src/model/presets';
import { libraryEntry } from '../src/model/banks/search';
import { similarSounds } from '../src/model/banks/similar';

test('similar sounds rank audible changes independently of names, color, output level and inaudible oscillators', () => {
  const source = { ...FACTORY_PRESETS[0], mix: 0, id: 'source', name: 'A' };
  const copy = {
    ...source,
    id: 'copy',
    name: 'Z',
    category: 'unrelated',
    volume: 0.02,
    visual: { ...source.visual, hueOffset: 99 },
    osc2: 'square' as const,
    tune2: 24,
  };
  const subtle = { ...source, id: 'subtle', cutoff: source.cutoff * 0.95 };
  const changed = {
    ...source,
    id: 'changed',
    osc1: 'sine' as const,
    attack: 8,
    cutoff: 52,
    sustain: 0.01,
  };
  const entries = [changed, subtle, source, copy].map(libraryEntry);
  assert.deepEqual(
    similarSounds(entries, source).map((e) => e.patch.id),
    ['copy', 'subtle', 'changed'],
  );
  assert.deepEqual(
    entries.map((e) => e.patch.id),
    ['changed', 'subtle', 'source', 'copy'],
  );
});
