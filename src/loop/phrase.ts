import {
  readLayerVariation,
  readNoteVariation,
  type NoteVariation,
  type LayerVariation,
} from './noteVariation';
import { parsePerformanceEvent, type PerformanceEvent } from '../model/types';

export type Bars = 1 | 2 | 4 | 8;
export type Grid = 'off' | '1/8' | '1/16';
export type TimedEvent = { beat: number; event: PerformanceEvent; variation?: NoteVariation };
export type Layer = { id: string; events: TimedEvent[]; variation?: LayerVariation };
export type Phrase = {
  bars: Bars;
  bpm: number;
  quantize: Grid;
  countIn: boolean;
  metronome: boolean;
  layers: Layer[];
};

export const MAX_LAYERS = 24;
export const MAX_EVENTS = 32000;
export const emptyPhrase = (): Phrase => ({
  bars: 2,
  bpm: 120,
  quantize: 'off',
  countIn: false,
  metronome: false,
  layers: [],
});

/** The extra loop span holds releases for notes that cross the wrap. */
export function parsePhrase(value: unknown): Phrase {
  if (!value || typeof value !== 'object') throw new Error('Missing phrase');
  const phrase = value as Phrase;
  if (
    ![1, 2, 4, 8].includes(phrase.bars) ||
    !Number.isFinite(phrase.bpm) ||
    phrase.bpm < 30 ||
    phrase.bpm > 300 ||
    !['off', '1/8', '1/16'].includes(phrase.quantize) ||
    typeof phrase.countIn !== 'boolean' ||
    typeof phrase.metronome !== 'boolean' ||
    !Array.isArray(phrase.layers) ||
    phrase.layers.length > MAX_LAYERS
  )
    throw new Error('Invalid loop settings');
  let count = 0;
  const ids = new Set<string>();
  const layers = phrase.layers.map((layer) => {
    if (
      !layer ||
      typeof layer.id !== 'string' ||
      !layer.id.length ||
      layer.id.length > 128 ||
      ids.has(layer.id) ||
      !Array.isArray(layer.events) ||
      (count += layer.events.length) > MAX_EVENTS
    )
      throw new Error('Invalid or oversized loop layer');
    ids.add(layer.id);
    const beats = phrase.bars * 4;
    const notes = new Map<string, number>();
    const sustained = new Set<string>();
    const pedalHeld = new Map<string, {source:string; note:number}>();
    const events = layer.events
      .map((item) => {
        if (!item || !Number.isFinite(item.beat) || item.beat < 0 || item.beat > beats * 2)
          throw new Error('Invalid loop timing');
        const event = parsePerformanceEvent(item.event);
        if (event.type === 'noteOn' && item.beat >= beats)
          throw new Error('Note starts outside the loop');
        if (item.variation !== undefined && event.type !== 'noteOn')
          throw Error('Note variation belongs on a note attack.');
        const variation = readNoteVariation(item.variation);
        return { beat: item.beat, event, ...(variation ? { variation } : {}) };
      })
      .sort((a, b) => a.beat - b.beat);
    for (const { event } of events) {
      if (event.type === 'sustain') {
        if (event.value >= 0.5) sustained.add(event.source);
        else {
          sustained.delete(event.source);
          for (const [key,n] of pedalHeld) if (n.source === event.source) pedalHeld.delete(key);
        }
      }
      if (event.type === 'noteExpression') {
        const key = JSON.stringify([event.source,event.id]);
        if (notes.get(key) !== event.note && pedalHeld.get(key)?.note !== event.note)
          throw Error('Per-note expression must belong to a sounding note.');
      }
      if (event.type === 'noteOn' || event.type === 'noteOff') {
        const key = JSON.stringify([event.source, event.id]);
        if (event.type === 'noteOn') {
          if (notes.has(key)) throw new Error('Overlapping loop note identifier');
          pedalHeld.delete(key);
          notes.set(key, event.note);
        } else {
          if (notes.get(key) !== event.note)
            throw new Error('Loop contains an unmatched note release');
          notes.delete(key);
          if (sustained.has(event.source)) pedalHeld.set(key,{source:event.source,note:event.note});
        }
      }
    }
    if (notes.size || sustained.size) throw new Error('Loop contains an unclosed note or pedal');
    const variation = readLayerVariation(layer.variation);
    return { id: layer.id, events, ...(variation ? { variation } : {}) };
  });
  return {
    bars: phrase.bars,
    bpm: phrase.bpm,
    quantize: phrase.quantize,
    countIn: phrase.countIn,
    metronome: phrase.metronome,
    layers,
  };
}

export function noteSpans(events: TimedEvent[]) {
  const held = new Map<string, { beat: number; note: number; velocity: number }>();
  const spans: { beat: number; end: number; note: number; velocity: number }[] = [];
  for (const { beat, event } of events) {
    if (event.type !== 'noteOn' && event.type !== 'noteOff') continue;
    const key = JSON.stringify([event.source, event.id]);
    if (event.type === 'noteOn')
      held.set(key, { beat, note: event.note, velocity: event.velocity });
    else {
      const start = held.get(key);
      if (start) spans.push({ ...start, end: beat });
      held.delete(key);
    }
  }
  return spans;
}
