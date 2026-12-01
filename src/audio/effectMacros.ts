import type { RackEffect, RackMacroMapping } from '../studio/trackEffects';
import type { EffectPoint, EffectSampler } from './effectAutomation';

const transformedPoints = new WeakMap<RackMacroMapping, WeakMap<readonly EffectPoint[], readonly EffectPoint[]>>();
/** Each wrapper owns only its rack's mappings. A direct Arrange envelope from
 * upstream wins; nested wrappers can therefore propagate a parent macro into
 * a child macro without overwriting an explicit parameter envelope. */
export function rackEffectSampler(rack: RackEffect, upstream?: EffectSampler): EffectSampler | undefined {
  const mappings = new Map((rack.macros ?? []).flatMap(macro => macro.mappings.map(mapping =>
    [mapping.effectId + '/' + mapping.key, { macro, mapping }] as const)));
  if (!mappings.size) return upstream;
  const convert = (mapping: RackMacroMapping, value: number) => mapping.min + (mapping.max - mapping.min) * Math.max(0, Math.min(1, value));
  const sample: EffectSampler = (id, key, beat) => {
    const direct = upstream?.(id, key, beat);
    if (direct !== undefined) return direct;
    const entry = mappings.get(id + '/' + key);
    if (!entry) return undefined;
    return convert(entry.mapping, upstream?.(rack.id, entry.macro.key, beat) ?? rack[entry.macro.key] ?? 0.5);
  };
  sample.points = (id, key) => {
    const direct = upstream?.points?.(id, key);
    if (direct?.length) return direct;
    const entry = mappings.get(id + '/' + key);
    if (!entry) return [];
    const source = upstream?.points?.(rack.id, entry.macro.key);
    if (!source?.length) return [];
    let cache = transformedPoints.get(entry.mapping);
    if (!cache) { cache = new WeakMap(); transformedPoints.set(entry.mapping, cache); }
    let points = cache.get(source);
    if (!points) {
      points = source.map(point => ({ ...point, value: convert(entry.mapping, point.value),
        ...(point.incomingValue === undefined ? {} : { incomingValue: convert(entry.mapping, point.incomingValue) }) }));
      cache.set(source, points);
    }
    return points;
  };
  return sample;
}
