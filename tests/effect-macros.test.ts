import test from 'node:test';
import assert from 'node:assert/strict';
import { captureRackVariation, effectiveTrackEffects, findTrackEffect, getEffectParameter, newTrackEffect,
  parseTrackEffects, pruneEffectMappings, RACK_MACRO_KEYS, recallRackVariation, type RackEffect } from '../src/studio/trackEffects';
import { rackEffectSampler } from '../src/audio/effectMacros';
import { sampledControl, type EffectSampler } from '../src/audio/effectAutomation';
import { mixValueAt, type MixPoint } from '../src/studio/mixAutomation';

function fixture() {
  const rack = newTrackEffect('rack'), nested = newTrackEffect('rack'), filter = newTrackEffect('filter');
  rack.macro1 = 0.25;
  nested.chains[0].effects = [filter]; rack.chains[0].effects = [nested];
  rack.macros = [{ key: 'macro1', name: 'Color', mappings: [{ effectId: nested.id, key: 'macro2', min: 1, max: 0 }] }];
  nested.macros = [{ key: 'macro2', name: 'Brightness', mappings: [{ effectId: filter.id, key: 'frequency', min: 100, max: 10000 }] }];
  return { rack, nested, filter };
}

test('nested inverted macros resolve effective values without replacing device identities or source settings', () => {
  const { rack, nested, filter } = fixture();
  assert.deepEqual(parseTrackEffects([rack]), [rack]);
  const effective = effectiveTrackEffects([rack]);
  assert.equal(getEffectParameter(findTrackEffect(effective, nested.id)!, 'macro2'), 0.75);
  assert.equal(getEffectParameter(findTrackEffect(effective, filter.id)!, 'frequency'), 7525);
  assert.equal(filter.frequency, 4000);
  assert.equal(nested.macro2, 0.5);
  assert.equal(findTrackEffect(effective, filter.id)?.id, filter.id);
});

test('all eight stable macro controls have numeric defaults in older rack documents', () => {
  const rack = newTrackEffect('rack');
  for (const key of RACK_MACRO_KEYS) delete rack[key];
  assert.deepEqual(parseTrackEffects([rack]), [rack]);
  for (const key of RACK_MACRO_KEYS) assert.equal(getEffectParameter(rack, key), 0.5);
  assert.equal(captureRackVariation(rack, 'Base').values.macro8, 0.5);
});

test('macro mappings reject missing and ancestor targets, duplicate owners, and out-of-range endpoints', () => {
  const { rack, nested, filter } = fixture();
  const missing = structuredClone(rack); missing.macros![0].mappings[0].effectId = 'missing';
  assert.throws(() => parseTrackEffects([missing]), /inside its rack/);
  const cycle = structuredClone(rack); (cycle.chains[0].effects[0] as RackEffect).macros![0].mappings[0].effectId = rack.id;
  assert.throws(() => parseTrackEffects([cycle]), /ancestor|cycles/);
  const duplicate = structuredClone(rack); duplicate.macros![0].mappings.push({ effectId: filter.id, key: 'frequency', min: 100, max: 1000 });
  assert.throws(() => parseTrackEffects([duplicate]), /only one rack macro/);
  nested.macros![0].mappings[0].max = 20001;
  assert.throws(() => parseTrackEffects([rack]), /mapping maximum/);
});

test('macro automation propagates hold jumps and inversions while explicit device automation wins', () => {
  const { rack, nested, filter } = fixture();
  const points: MixPoint[] = [{ beat: 0, value: 0.2, curve: 'hold' }, { beat: 1, value: 0.8, curve: 'linear' },
    { beat: 2, value: 0.4, incomingValue: 0.6, curve: 'hold' }];
  const source: EffectSampler = Object.assign((id: string, key: string, beat: number) =>
    id === rack.id && key === 'macro1' ? mixValueAt(points, beat, 0.25) : undefined,
  { points: (id: string, key: string) => id === rack.id && key === 'macro1' ? points : [] });
  const outer = rackEffectSampler(rack, source), inner = rackEffectSampler(nested, outer)!;
  assert.equal(inner(filter.id, 'frequency', 0.99), 8020);
  assert(Math.abs(inner(filter.id, 'frequency', 1)! - 2080) < 1e-9);
  assert.equal(sampledControl(inner, filter.id, 'frequency', 1, 4000, 'left'), 8020);
  assert.equal(sampledControl(inner, filter.id, 'frequency', 2, 4000, 'left'), 4060);
  assert.equal(inner(filter.id, 'frequency', 2), 6040);
  assert.equal(inner.points!(filter.id, 'frequency'), inner.points!(filter.id, 'frequency'));
  const direct: EffectSampler = Object.assign((id: string, key: string, beat: number) => id === filter.id && key === 'frequency' ? 1234 : source(id, key, beat),
    { points: (id: string, key: string) => id === filter.id && key === 'frequency' ? [{ beat: 0, value: 1234, curve: 'hold' as const }] : source.points!(id, key) });
  const overridden = rackEffectSampler(nested, rackEffectSampler(rack, direct))!;
  assert.equal(overridden(filter.id, 'frequency', 1.5), 1234);
  const display = effectiveTrackEffects([rack], (id, key) => id === filter.id && key === 'frequency');
  assert.equal(getEffectParameter(findTrackEffect(display, filter.id)!, 'frequency'), 4000);
});

test('variation recall changes all macro positions in one graph edit and preserves mapping addresses', () => {
  const { rack, filter } = fixture();
  rack.variations = [captureRackVariation(rack, 'Warm')];
  const changed = { ...rack, macro1: 0.9, macro8: 0.1 };
  const recalled = recallRackVariation(changed, rack.variations[0].id);
  assert.equal(recalled.macro1, 0.25); assert.equal(recalled.macro8, 0.5);
  assert.equal(recalled.id, rack.id); assert.equal(findTrackEffect([recalled], filter.id)?.id, filter.id);
  assert.deepEqual(recalled.macros, rack.macros);
  assert.deepEqual(parseTrackEffects(JSON.parse(JSON.stringify([recalled]))), [recalled]);
});

test('the first automation knot uses the explicit pre-lane base rather than the mapped static value', () => {
  const { rack, nested, filter } = fixture();
  const points: MixPoint[] = [{ beat: 2, value: 0.8, incomingValue: 0.9, curve: 'hold' }];
  const source: EffectSampler = Object.assign((id: string, key: string, beat: number) =>
    id === nested.id && key === 'macro2' ? mixValueAt(points, beat, 0.5) : undefined,
  { points: (id: string, key: string) => id === nested.id && key === 'macro2' ? points : [] });
  const sample = rackEffectSampler(nested, rackEffectSampler(rack, source))!;
  assert.equal(sampledControl(sample, filter.id, 'frequency', 2, 7525, 'left'), 5050);
  assert.equal(sampledControl(sample, filter.id, 'frequency', 2, 7525), 8020);
});

test('renaming, reordering and deleting devices or variations keeps surviving IDs and removes dangling mappings', () => {
  const { rack, nested, filter } = fixture();
  rack.variations = [captureRackVariation(rack, 'First'), captureRackVariation(rack, 'Second')];
  const firstId = rack.variations[0].id;
  rack.variations.reverse(); rack.variations[1].name = 'Renamed'; rack.variations.splice(0, 1);
  rack.chains.reverse(); rack.macros![0].name = 'Renamed color';
  assert.equal(rack.variations[0].id, firstId);
  assert.equal(findTrackEffect([rack], filter.id)?.id, filter.id);
  nested.chains[0].effects = [];
  const pruned = pruneEffectMappings([rack]);
  assert.equal((findTrackEffect(pruned, nested.id) as RackEffect).macros![0].mappings.length, 0);
  assert.equal((pruned[0] as RackEffect).macros![0].mappings[0].effectId, nested.id);
  assert.doesNotThrow(() => parseTrackEffects(pruned));
});
