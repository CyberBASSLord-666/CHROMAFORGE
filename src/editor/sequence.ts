import type {NoteVariation} from '../loop/noteVariation';
import { newId, CONTROL_LABELS, type ControlTarget, type PerformanceEvent } from '../model/types';
import type { Layer, Phrase, TimedEvent } from '../loop/phrase';

export const MIN_LENGTH = 1 / 960;
const sharpNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const noteName = (n: number) => sharpNames[n % 12] + (Math.floor(n / 12) - 1);
export const bounded = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
export const snapped = (v: number, grid: number) => (grid ? Math.round(v / grid) * grid : v);
export type ExpressionDimension = 'pitch' | 'pressure' | 'slide';
export type NotePoint = { index: number; beat: number; offset: number; dimension: ExpressionDimension; value: number };
export type NoteValues = { expression?: NotePoint[]; variation?:NoteVariation; start: number; length: number; pitch: number; velocity: number };
export type EditorNote = NoteValues & {
  expression: NotePoint[];
  soundingUntil: number;
  key: string;
  source: string;
  id: string;
  on: number;
  off: number;
};

export function collectNotes(layer: Layer): EditorNote[] {
  const result: EditorNote[] = [],
    held = new Map<string, EditorNote>(),
    latched = new Map<string, Map<string, EditorNote>>(),
    pedal = new Set<string>(),
    uses = new Map<string, number>();
  layer.events.forEach(({ event: e, beat }, ix) => {
    if (e.type === 'sustain') {
      if (e.value >= 0.5) pedal.add(e.source);
      else {
        pedal.delete(e.source);
        for (const note of latched.get(e.source)?.values() ?? []) note.soundingUntil = beat;
        latched.delete(e.source);
      }
      return;
    }
    if (e.type === 'noteExpression') {
      const n = held.get(JSON.stringify([e.source, e.id])) ?? latched.get(e.source)?.get(e.id);
      if (n) n.expression.push({ index: ix, beat, offset: beat - n.start, dimension: e.dimension, value: e.value });
      return;
    }
    if (e.type !== 'noteOn' && e.type !== 'noteOff') return;
    const identity = JSON.stringify([e.source, e.id]);
    if (e.type === 'noteOn') {
      const previous = latched.get(e.source)?.get(e.id);
      if (previous) { previous.soundingUntil=beat; latched.get(e.source)?.delete(e.id); }
      const count = uses.get(identity) ?? 0;
      uses.set(identity, count + 1);
      const note: EditorNote = {
        expression: [],
        soundingUntil: beat,
        source: e.source,
        id: e.id,
        ...(layer.events[ix].variation?{variation:layer.events[ix].variation}:{}),
        key: identity + '/' + count,
        on: ix,
        off: -1,
        start: beat,
        length: 0,
        pitch: e.note,
        velocity: e.velocity,
      };
      result.push(note);
      held.set(identity, note);
    } else {
      const note = held.get(identity);
      if (note) {
        note.off = ix;
        note.length = beat - note.start;
        note.soundingUntil = beat;
        held.delete(identity);
        if (pedal.has(e.source)) {
          const heldByPedal = latched.get(e.source) ?? new Map();
          heldByPedal.set(e.id, note);
          latched.set(e.source, heldByPedal);
        }
      }
    }
  });
  return result;
}
export function checkNote(v: NoteValues, beats: number, allowInstant = false) {
  if (!Number.isInteger(v.pitch) || v.pitch < 0 || v.pitch > 127)
    throw Error('Pitch must be a MIDI note from 0 to 127.');
  if (!Number.isFinite(v.start) || v.start < 0 || v.start >= beats)
    throw Error('A note must start inside the loop.');
  if (
    !Number.isFinite(v.length) ||
    (allowInstant ? v.length < 0 : v.length <= 0) ||
    v.start + v.length > beats * 2 + 1e-10
  )
    throw Error('Choose a positive length within the loop and its release tail.');
  if (!Number.isFinite(v.velocity) || v.velocity < 0 || v.velocity > 1)
    throw Error('Velocity must be between 0 and 127.');
}
/** When moving a bend with a key, fit any pedal-only tail into the pedal window at its
 * destination. Without a pedal there, fit the complete shape into the new key length. */
function remapTouches(layer:Layer, source:string, points:NotePoint[], oldLength:number, start:number, length:number) {
  const longest = points.reduce((end,p)=>Math.max(end,p.offset),oldLength);
  if (longest <= oldLength) return points.map(p => oldLength ? p.offset / oldLength * length : 0);
  const release = start+length;
  let held=false, pedalEnd=release;
  for (const {beat,event} of layer.events) {
    if (event.type!=='sustain' || event.source!==source) continue;
    if (beat <= release) held=event.value>=0.5;
    else if (held && event.value<0.5) { pedalEnd=beat; break; }
  }
  // A point at precisely pedal-up must be delivered first, regardless of its
  // previous position in the stable chronological event list.
  if (pedalEnd <= release) {
    return points.map(p => p.offset/longest*Math.max(0,length-1e-9));
  }
  const scale=Math.min(1,(pedalEnd-release-1e-9)/(longest-oldLength));
  return points.map(p => p.offset>oldLength ? length+(p.offset-oldLength)*Math.max(0,scale)
    : oldLength ? p.offset/oldLength*length : 0);
}

export function createNote(layer: Layer, values: NoteValues, beats: number, source = 'keys') {
  checkNote(values, beats);
  const id = 'edit-' + newId();
  const points = values.expression ?? [];
  const offsets = remapTouches(layer,source,points,values.length,values.start,values.length);
  const events: TimedEvent[] = [
    ...layer.events,
    {
      beat: values.start,
      ...(values.variation?{variation:values.variation}:{}),
      event: { type: 'noteOn', source, id, note: values.pitch, velocity: values.velocity },
    },
    ...points.map((point,index): TimedEvent => ({
      beat: values.start + offsets[index],
      event: { type: 'noteExpression', id, source, note: values.pitch, dimension: point.dimension, value: point.value },
    })),
    {
      beat: Math.min(beats * 2, values.start + values.length),
      event: { type: 'noteOff', source, id, note: values.pitch },
    },
  ];
  return { layer: { ...layer, events }, key: JSON.stringify([source, id]) + '/0' };
}
/** Rewrite only the selected pairs. Other sources, pedal edges, aftertouch and automation retain their events. */
export function updateNotes(
  layer: Layer,
  notes: EditorNote[],
  transform: (n: EditorNote) => NoteValues,
  beats: number,
  retimedIdentity: (note: EditorNote) => string = () => 'edit-' + newId(),
): Layer {
  const events = layer.events.slice();
  const seen = new Set<string>(),
    repeated = new Set<string>();
  for (const { event } of events) {
    if (event.type !== 'noteOn') continue;
    const k = JSON.stringify([event.source, event.id]);
    if (seen.has(k)) repeated.add(k);
    seen.add(k);
  }
  let changed = false;
  for (const n of notes) {
    const v = transform(n);
    checkNote(v, beats, n.length === 0);
    if (
      v.start === n.start &&
      v.length === n.length &&
      v.pitch === n.pitch &&
      v.velocity === n.velocity
    )
      continue;
    changed = true;
    // Imported projects may recycle a gesture ID after release. Give the
    // retimed pair an independent identity so it can cross its old neighbour.
    const retimed = n.start !== v.start || n.length !== v.length;
    const id = retimed && repeated.has(JSON.stringify([n.source, n.id])) ? retimedIdentity(n) : n.id;
    events[n.on] = {
      ...events[n.on],
      beat: v.start,
      event: { type: 'noteOn', source: n.source, id, note: v.pitch, velocity: v.velocity },
    };
    const offsets = retimed ? remapTouches(layer,n.source,n.expression,n.length,v.start,v.length) : n.expression.map(p=>p.offset);
    for (const [i,point] of n.expression.entries()) {
      const offset = offsets[i];
      events[point.index] = {
        beat: Math.min(beats * 2, v.start + offset),
        event: { type: 'noteExpression', id, source: n.source, note: v.pitch, dimension: point.dimension, value: point.value },
      };
    }
    events[n.off] = {
      beat:
        v.start === n.start && v.length === n.length
          ? layer.events[n.off].beat
          : Math.min(beats * 2, v.start + v.length),
      event: { type: 'noteOff', source: n.source, id, note: v.pitch },
    };
  }
  return changed ? { ...layer, events } : layer;
}
export function deleteNote(layer: Layer, n: EditorNote): Layer {
  const removed = new Set([n.on, n.off, ...(n.expression ?? []).map((p) => p.index)]);
  return { ...layer, events: layer.events.filter((_, i) => !removed.has(i)) };
}
export const LANE_LABELS = {
  ...CONTROL_LABELS,
  bend: 'Pitch bend',
  mod: 'Modulation wheel',
  pressure: 'Channel pressure',
  poly: 'Key pressure',
  sustain: 'Sustain pedal',
};
export type Lane = keyof typeof LANE_LABELS;
export interface Point {
  index: number;
  beat: number;
  value: number;
}
export function pointsFor(layer: Layer, lane: Lane, source: string, pitch: number): Point[] {
  const points: Point[] = [];
  layer.events.forEach(({ beat, event: e }, index) => {
    if (e.source !== source || e.type === 'noteOn' || e.type === 'noteOff') return;
    const matches =
      e.type === 'automation'
        ? e.target === lane
        : e.type === 'pressure'
          ? e.note === undefined
            ? lane === 'pressure'
            : lane === 'poly' && e.note === pitch
          : e.type === lane;
    if (matches) points.push({ index, beat, value: e.value });
  });
  return points;
}
export function changePoint(
  layer: Layer,
  lane: Lane,
  source: string,
  pitch: number,
  beats: number,
  index: number | null,
  values: { beat: number; value: number } | null,
): Layer {
  const events = layer.events.slice();
  if (values) {
    const { beat, value } = values;
    if (!Number.isFinite(beat) || beat < 0 || beat > beats * 2)
      throw Error('The point must fall within the loop or its release tail.');
    if (!Number.isFinite(value) || value < (lane === 'bend' ? -1 : 0) || value > 1)
      throw Error('The point is outside this parameter’s range.');
    if (lane === 'poly' && (!Number.isInteger(pitch) || pitch < 0 || pitch > 127))
      throw Error('Key pressure needs a MIDI note from 0 to 127.');
    let event: PerformanceEvent;
    if (lane === 'poly') event = { type: 'pressure', source, note: pitch, value };
    else if (lane === 'bend' || lane === 'mod' || lane === 'pressure' || lane === 'sustain')
      event = { type: lane, source, value: lane === 'sustain' ? Number(value >= 0.5) : value };
    else event = { type: 'automation', source, target: lane as ControlTarget, value };
    const entry = { beat, event };
    if (index === null) events.push(entry);
    else events[index] = entry;
  } else if (index !== null) events.splice(index, 1);
  events.sort((a, b) => a.beat - b.beat);
  if (lane === 'sustain') {
    const pedal = events
      .filter((e) => e.event.source === source && e.event.type === 'sustain')
      .at(-1);
    if (pedal && pedal.event.type === 'sustain' && pedal.event.value >= 0.5) {
      if (!values)
        throw Error('Remove the preceding pedal-down point before deleting its final release.');
      if (pedal.beat >= beats * 2)
        throw Error('Leave room for the pedal-up point before the release tail ends.');
      events.push({
        beat: pedal.beat < beats ? beats : beats * 2,
        event: { type: 'sustain', source, value: 0 },
      });
    }
  }
  return { ...layer, events };
}
export function replaceLayer(phrase: Phrase, layer: Layer) {
  const result = phrase.layers.filter((l) => l.id !== layer.id);
  const old = phrase.layers.findIndex((l) => l.id === layer.id);
  if (layer.events.length) result.splice(old < 0 ? result.length : old, 0, layer);
  return result;
}
