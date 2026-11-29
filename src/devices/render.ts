import { immediateNode, processKey } from './operators';
import { collectNotes, type EditorNote } from '../editor/sequence';
import { MAX_EVENTS, type Layer, type TimedEvent } from '../loop/phrase';
import type { NoteVariation } from '../loop/noteVariation';
import type { PerformanceEvent } from '../model/types';
import { parseMidiDevice, PHRASE_INPUT, type MidiDeviceProgram, type DeviceNode } from './program';

type Dimension = 'pitch' | 'pressure' | 'slide';
type Point = { offset: number; dimension: Dimension; value: number; index: number };
interface Packet {
  start: number;
  duration: number;
  pitch: number;
  velocity: number;
  source: string;
  variation?: NoteVariation;
  points: Point[];
  timeScale: number;
  on: number;
  off: number;
}

// Each graph is evaluated at most once per explicit preview or application. A branching
// graph must fit both the phrase event limit and a cumulative working-set limit.
const WORK_UNITS = MAX_EVENTS * 5;
const identity = (source: string, id: string | number) => JSON.stringify([source, id]);
function layerPackets(layer: Layer): { packets: Packet[]; controls: TimedEvent[] } {
  const notes = collectNotes(layer);
  const packets = notes.map((note: EditorNote): Packet => ({
    source: note.source, pitch: note.pitch, velocity: note.velocity, variation: note.variation,
    start: note.start, duration: note.length, timeScale: 1, on: note.on, off: note.off,
    points: (note.expression ?? []).map(p => ({ offset: p.offset, dimension: p.dimension, value: p.value, index: p.index })),
  }));
  // Convert MIDI 1.0 poly key pressure to voice-attached points so it follows transposition
  // and branching as well. Source-wide expression, pedals and automation keep their clock.
  const controls: TimedEvent[] = [];
  if (!layer.events.some(item => item.event.type === 'pressure' && item.event.note !== undefined)) {
    return { packets, controls: layer.events.filter(item => !['noteOn', 'noteOff', 'noteExpression'].includes(item.event.type)) };
  }
  const attacks = new Map(packets.map(p => [p.on, p]));
  const held = new Map<string, Set<Packet>>(), pedals = new Set<string>();
  const tails = new Map<string, Packet[]>();
  let attached = 0;
  const release = (packet: Packet) => held.get(identity(packet.source, packet.pitch))?.delete(packet);
  const releases = new Map(packets.map(p => [p.off, p]));
  for (const [index, item] of layer.events.entries()) {
    const e = item.event;
    if (e.type === 'noteOn') {
      const p = attacks.get(index);
      if (!p) continue;
      const key = identity(e.source, e.note);
      const set = held.get(key) ?? new Set<Packet>();
      set.add(p);
      held.set(key, set);
    } else if (e.type === 'noteOff') {
      const p = releases.get(index);
      if (!p) continue;
      if (pedals.has(e.source)) {
        const pending = tails.get(e.source) ?? [];
        pending.push(p);
        tails.set(e.source, pending);
      } else release(p);
    } else if (e.type === 'pressure' && e.note !== undefined) {
      for (const p of held.get(identity(e.source, e.note)) ?? []) {
        if (++attached > MAX_EVENTS) throw Error('Polyphonic pressure exceeds the device event budget.');
        p.points.push({ offset: item.beat - p.start, dimension: 'pressure', value: e.value, index });
      }
    } else if (e.type !== 'noteExpression') {
      controls.push(item);
      if (e.type === 'sustain') {
        if (e.value >= 0.5) pedals.add(e.source);
        else {
          pedals.delete(e.source);
          for (const pending of tails.get(e.source) ?? []) release(pending);
          tails.delete(e.source);
        }
      }
    }
  }
  return { packets, controls };
}

function transform(node: DeviceNode, input: Packet[], length: number): Packet[] {
  if (immediateNode(node)) return input.flatMap(n => {
    const result = processKey(node, n, n.start);
    return result ? [result === n ? n : { ...n, pitch: result.pitch, velocity: result.velocity }] : [];
  });
  switch (node.kind) {
    case 'delay': return input.map(n => ({ ...n, start: (n.start + node.beats) % length }));
    case 'gate': return input.map(n => ({ ...n, duration: n.duration * node.ratio, timeScale: n.timeScale * node.ratio }));
    case 'sequence': {
      const notes: Packet[] = [];
      for (let step = 0; step * node.step < length; step++) {
        const pitch = node.pitches[step % node.pitches.length];
        if (pitch !== null) notes.push({ start: step * node.step, duration: node.step * node.gate, pitch,
          velocity: node.velocity, source: 'device-sequence', points: [], timeScale: 1, on: 0, off: 1 });
      }
      return notes;
    }
  }
}

export function renderDevice(program: MidiDeviceProgram, layer: Layer, beats: number): Layer {
  const graph = parseMidiDevice(program);
  if (![4, 8, 16, 32].includes(beats)) throw Error('Choose a supported phrase length.');
  if (graph.output === PHRASE_INPUT) return layer;
  const { packets, controls } = layerPackets(layer);
  const values = new Map<string, Packet[]>([[PHRASE_INPUT, packets]]);
  const weights = new Map<string, number>();
  const weight = (events: Packet[]) => events.reduce((sum, packet) => sum + 2 + packet.points.length, 0);
  weights.set(PHRASE_INPUT, weight(packets));
  let work = 0;
  const used = new Set([graph.output]);
  for (let i = graph.nodes.length - 1; i >= 0; --i) {
    const n = graph.nodes[i];
    if (used.has(n.id)) for (const id of n.inputs) used.add(id);
  }
  for (const node of graph.nodes) {
    if (!used.has(node.id)) continue;
    const cost = node.inputs.reduce((sum, id) => sum + (weights.get(id) ?? 0), 0);
    work += cost;
    if (cost > MAX_EVENTS || work > WORK_UNITS)
      throw Error('This graph creates too many overlapping notes or expression points. Shorten the input or remove a branch.');
    const next = transform(node, node.inputs.flatMap(id => values.get(id)!), beats);
    values.set(node.id, next);
    weights.set(node.id, weight(next));
  }
  const output = values.get(graph.output)!;
  if (weight(output) + controls.length > MAX_EVENTS) throw Error('The device output exceeds the phrase event limit.');
  const positions = new Map(layer.events.map((item, index) => [item, index]));
  const staged: { item: TimedEvent; order: number }[] = controls.map(item => ({ item, order: positions.get(item)! }));
  output.forEach((n, i) => {
    const voice = { source: n.source, note: n.pitch, id: 'device-' + i };
    const end = Math.min(beats * 2, n.start + n.duration);
    staged.push({ item: { beat: n.start, event: { type: 'noteOn', ...voice, velocity: n.velocity }, ...(n.variation ? { variation: n.variation } : {}) }, order: n.on });
    for (const point of n.points) {
      const beat = n.start + point.offset * n.timeScale;
      if (beat > beats * 2) continue;
      staged.push({ item: { beat, event: { type: 'noteExpression', ...voice, dimension: point.dimension, value: point.value } }, order: point.index });
    }
    staged.push({ item: { beat: end, event: { type: 'noteOff', ...voice } }, order: n.off });
  });
  staged.sort((a, b) => a.item.beat - b.item.beat || a.order - b.order);
  const pedals = new Set<string>();
  const active = new Set<string>();
  const sustained = new Map<string, Set<string>>();
  const events: TimedEvent[] = [];
  for (const { item } of staged) {
    const e: PerformanceEvent = item.event;
    if (e.type === 'sustain') {
      if (e.value >= 0.5) pedals.add(e.source);
      else {
        pedals.delete(e.source);
        sustained.delete(e.source);
      }
    } else if (e.type === 'noteOn') active.add(e.id);
    else if (e.type === 'noteOff') {
      active.delete(e.id);
      if (pedals.has(e.source)) {
        const set = sustained.get(e.source) ?? new Set<string>();
        set.add(e.id);
        sustained.set(e.source, set);
      }
    } else if (e.type === 'noteExpression' && !active.has(e.id) && !sustained.get(e.source)?.has(e.id))
      continue;
    events.push(item);
  }
  return { ...layer, events };
}
