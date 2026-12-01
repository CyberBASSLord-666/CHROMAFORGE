import type { PerformanceEvent } from '../model/types';
import type { Layer, Phrase, TimedEvent } from './phrase';

export interface NoteVariation {
  chance: number;
  velocity: number;
  /** Preserve the random decision when a committed edit gives a reused note
   * gesture a new identity. The layer's current seed is still applied. */
  identity?: number;
}
export interface LayerVariation {
  seed: number;
  pass: number;
  evolve: boolean;
}
export const DEFAULT_NOTE: Readonly<NoteVariation> = { chance: 100, velocity: 0 };
export const DEFAULT_LAYER: Readonly<LayerVariation> = { seed: 1, pass: 0, evolve: false };
const uint = (n: unknown, max: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;
export function readNoteVariation(value: unknown): NoteVariation | undefined {
  if (value === undefined) return;
  const v = value as NoteVariation;
  if (!v || !uint(v.chance, 100) || !uint(v.velocity, 127) || v.identity !== undefined && !uint(v.identity, 0xffffffff))
    throw Error('Choose note chance from 0–100% and velocity variation from 0–127.');
  if (v.chance === 100 && v.velocity === 0) return;
  return { chance: v.chance, velocity: v.velocity, ...(v.identity === undefined ? {} : { identity: v.identity }) };
}
export function readLayerVariation(value: unknown): LayerVariation | undefined {
  if (value === undefined) return;
  const v = value as LayerVariation;
  if (!v || !uint(v.seed, 0xffffffff) || !uint(v.pass, 65535) || typeof v.evolve !== 'boolean')
    throw Error('Choose a 32-bit seed, a pass from 0–65535 and a valid repeat mode.');
  if (v.seed === DEFAULT_LAYER.seed && v.pass === 0 && !v.evolve) return;
  return { seed: v.seed, pass: v.pass, evolve: v.evolve };
}
export function phraseHasVariableNotes(phrase: Phrase) {
  return phrase.layers.some((layer) => layer.events.some((item) => !!item.variation));
}
export function phraseUsesVariation(phrase: Phrase) {
  return phrase.layers.some(
    (layer) => !!layer.variation || layer.events.some((item) => !!item.variation),
  );
}
export function hashText(input: string) {
  let v = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) v = Math.imul(v ^ input.charCodeAt(i), 0x01000193);
  return v >>> 0;
}
// Integer mixing and separate counters make decisions independent of event traversal,
// transport look-ahead, channel count, rendering chunk size and other selected notes.
export function mix32(input: number) {
  let x = input >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}
export interface NoteRule {
  salt: number;
  pass: number;
  evolve: boolean;
  chance: number;
  velocity: number;
}
const plans = new WeakMap<Layer, Map<TimedEvent, NoteRule> | null>();
export function rulesForLayer(layer: Layer) {
  const prior = plans.get(layer);
  if (prior !== undefined) return prior;
  if (!layer.events.some((item) => item.variation)) {
    plans.set(layer, null);
    return null;
  }
  const byEvent = new Map<TimedEvent, NoteRule>(),
    held = new Map<string, NoteRule>(),
    occurrences = new Map<string, number>();
  const config = layer.variation ?? DEFAULT_LAYER;
  for (const item of layer.events) {
    const event = item.event;
    if (event.type !== 'noteOn' && event.type !== 'noteOff' && event.type !== 'noteExpression') continue;
    const key = JSON.stringify([event.source, event.id]);
    if (event.type === 'noteOn') {
      const count = occurrences.get(key) ?? 0;
      occurrences.set(key, count + 1);
      held.delete(key);
      if (!item.variation) continue;
      const rule = {
        salt:
          (item.variation.identity ?? hashText(JSON.stringify([layer.id, event.source, event.id, count]))) ^ mix32(config.seed),
        pass: config.pass,
        evolve: config.evolve,
        ...item.variation,
      };
      held.set(key, rule);
      byEvent.set(item, rule);
    } else {
      const rule = held.get(key);
      // Curves on a pedal-held note retain the attack's decision until this ID is reused.
      if (rule) byEvent.set(item, rule);
    }
  }
  plans.set(layer, byEvent);
  return byEvent;
}
export const songCycle = (beat: number, length: number) =>
  Math.max(0, Math.floor((beat + 1e-7) / length));
export function variedEvent(
  event: PerformanceEvent,
  rule: NoteRule | undefined,
  cycle: number,
): PerformanceEvent | null {
  if (!rule) return event;
  const pass = rule.pass + (rule.evolve ? cycle : 0);
  const key = rule.salt ^ mix32(pass ^ 0x9e3779b9);
  if (rule.chance === 0 || (rule.chance < 100 && mix32(key) / 0x100000000 >= rule.chance / 100))
    return null;
  if (event.type !== 'noteOn' || !rule.velocity) return event;
  const offset =
    Math.floor((mix32(key ^ 0x85ebca6b) / 0x100000000) * (2 * rule.velocity + 1)) - rule.velocity;
  const velocity = Math.max(1, Math.min(127, Math.round(event.velocity * 127) + offset)) / 127;
  return { ...event, velocity };
}
