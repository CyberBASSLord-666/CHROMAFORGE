import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { libraryEntry, searchLibrary } from '../src/model/banks/search';
import { similarSounds } from '../src/model/banks/similar';
import { FACTORY_PRESETS } from '../src/model/presets';
import {
  changeInstrumentSource,
  recordedAudition,
  recordedControl,
} from '../src/model/recordedPatch';
import { getControl, type Patch } from '../src/model/types';

const original: Patch = {
  ...structuredClone(FACTORY_PRESETS[0]),
  lfoTarget: 'wavePosition',
  visual: { ...FACTORY_PRESETS[0].visual, xTarget: 'mix', yTarget: 'cutoff' },
  mappings: {
    ...FACTORY_PRESETS[0].mappings,
    space: { target: 'stringDecay', min: 0.2, max: 0.9 },
  },
};

test('switching to a recording keeps audible mappings and replaces oscillator-only destinations', () => {
  const guitar = changeInstrumentSource(original, 'steel-session');
  assert.equal(guitar.lfoTarget, 'cutoff');
  assert.equal(guitar.recordedBank, 'steel-session');
  assert.equal(guitar.mappings.space.target, 'reverb');
  assert.equal(guitar.space, getControl(guitar, 'reverb'));
  assert.deepEqual(guitar.mappings.heat, original.mappings.heat);
  assert.equal(guitar.visual.yTarget, 'cutoff');
  assert.ok(recordedControl(guitar.visual.xTarget));
  assert.notEqual(guitar.visual.xTarget, guitar.visual.yTarget);
  assert.equal(original.mappings.space.target, 'stringDecay');
  assert.deepEqual(
    [guitar.osc1, guitar.osc2, guitar.drive],
    [original.osc1, original.osc2, original.drive],
  );
  assert.ok(!Object.hasOwn(changeInstrumentSource(guitar, ''), 'recordedBank'));
});

test('recorded patch previews compare layers at a constant pitch and their user copies remain discoverable', () => {
  const guitar = changeInstrumentSource(original, 'steel-session');
  const alternate: Patch = {
    ...guitar,
    id: 'private-copy',
    name: 'My studio patch',
    osc1: 'square',
    osc2: 'string',
    mix: 0.95,
    sub: 1,
    noise: 1,
    detune: 50,
  };
  const close = { ...guitar, id: 'processed', reverb: guitar.reverb + 0.01 };
  assert.equal(
    similarSounds([libraryEntry(close), libraryEntry(alternate)], guitar)[0].patch.id,
    alternate.id,
  );
  assert.deepEqual(
    searchLibrary([libraryEntry(alternate)], 'steel sampled guitar', '', '').map((x) => x.patch.id),
    [alternate.id],
  );
  const preview = recordedAudition(guitar)!;
  assert.equal(preview.notes.length, 3);
  assert.equal(new Set(preview.notes.map((n) => n.note)).size, 1);
  assert.deepEqual(
    preview.notes.map((n) => Math.round(n.velocity * 127)),
    [25, 73, 112],
  );
  assert.equal(recordedAudition(original), undefined);
});
