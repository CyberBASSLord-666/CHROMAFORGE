import type { PerformanceEvent } from '../model/types';
import { parseMidiDevice, PHRASE_INPUT, type MidiDeviceProgram } from './program';
import { keyProcessors, processKey, type ImmediateNode, type KeyValue } from './operators';

const MAX_PATHS = 16;
export function liveDevicePlan(input: MidiDeviceProgram): ImmediateNode[][] {
  const program = parseMidiDevice(input);
  const used = new Set([program.output]);
  for (const node of [...program.nodes].reverse()) if (used.has(node.id)) {
    node.inputs.forEach(id => used.add(id));
  }
  const paths = new Map<string, ImmediateNode[][]>([[PHRASE_INPUT, [[]]]]);
  for (const node of program.nodes) {
    if (!used.has(node.id)) continue;
    const processors = keyProcessors(node);
    if (!processors)
      throw Error('Live playing supports pitch, scale, chords, random pitch, range, velocity, accent and layering. Use Preview output and Apply to phrase for delay, length or step sequence nodes.');
    const incoming = node.inputs.flatMap(id => paths.get(id)!);
    if (incoming.length * processors.length > MAX_PATHS)
      throw Error('Live devices support up to 16 output branches per played key.');
    paths.set(node.id, incoming.flatMap(branch => processors.map(processor =>
      processor.kind === 'merge' ? branch : [...branch, processor])));
  }
  return paths.get(program.output)!;
}

type Voice = { id: string; note: number };
type Gesture = { note: number; voices: Voice[]; released: boolean };
type Port = { keys: Map<string, Gesture>; pedal: boolean };
type Emit = (event: PerformanceEvent) => void;

/** Runs synchronously before the normal live audio/capture route. Original MIDI note identity
 * is retained until its physical release (or pedal-up) so MPE follows every generated voice. */
export class LiveDeviceRouter {
  private program: MidiDeviceProgram | null = null;
  private paths: ImmediateNode[][] = [];
  private serial = 0;
  private attack = 0;
  private ports = new Map<string, Port>();
  private listeners = new Set<() => void>();
  private lastAt = 0;
  private beat = 0;
  private tempo = 120;
  getSnapshot = () => this.program;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  use(program: MidiDeviceProgram | null, at: number, bpm: number) {
    const paths = program ? liveDevicePlan(program) : [];
    this.clear();
    this.paths = paths;
    this.program = program;
    this.lastAt = at;
    this.beat = 0;
    this.tempo = bpm;
    for (const listener of this.listeners) listener();
  }
  release(source: string) { this.ports.delete(source); }
  clear() { this.ports.clear(); this.attack = 0; }
  route(event: PerformanceEvent, at: number, bpm: number, transportBeat: number | null, emit: Emit) {
    if (!this.program) { emit(event); return; }
    this.beat += Math.max(0, at - this.lastAt) * this.tempo / 60;
    this.lastAt = at;
    this.tempo = bpm;
    const source = event.source;
    let port = this.ports.get(source);
    if (event.type === 'noteOn' || event.type === 'sustain' && event.value >= 0.5) {
      if (!port) { port = { keys: new Map(), pedal: false }; this.ports.set(source, port); }
    }
    const releaseVoices = (gesture: Gesture) => {
      for (const voice of gesture.voices) emit({ type: 'noteOff', source, ...voice });
    };
    if (event.type === 'noteOn' && port) {
      const previous = port.keys.get(event.id);
      if (previous && !previous.released) releaseVoices(previous);
      port.keys.delete(event.id);
      if (port.keys.size >= 256) {
        const oldest = port.keys.entries().next().value;
        if (oldest) {
          if (!oldest[1].released) releaseVoices(oldest[1]);
          port.keys.delete(oldest[0]);
        }
      }
      const voices: Voice[] = [];
      const attack = this.attack++;
      for (const branch of this.paths) {
        let key: KeyValue | null = { pitch: event.note, velocity: event.velocity };
        for (const node of branch) {
          key = processKey(node, key, transportBeat ?? this.beat, attack);
          if (!key) break;
        }
        if (!key) continue;
        const voice = { id: 'live-device-' + ++this.serial, note: key.pitch };
        voices.push(voice);
        emit({ type: 'noteOn', source, ...voice, velocity: key.velocity });
      }
      port.keys.set(event.id, { note: event.note, voices, released: false });
    } else if (event.type === 'noteOff') {
      const gesture = port?.keys.get(event.id);
      if (gesture && !gesture.released) {
        releaseVoices(gesture);
        if (port!.pedal) gesture.released = true;
        else port!.keys.delete(event.id);
      }
    } else if (event.type === 'noteExpression') {
      const gesture = port?.keys.get(event.id);
      if (gesture) for (const voice of gesture.voices) emit({ ...event, ...voice });
    } else if (event.type === 'pressure' && event.note !== undefined) {
      const pitches = new Set<number>();
      for (const gesture of port?.keys.values() ?? []) if (gesture.note === event.note)
        gesture.voices.forEach(v => pitches.add(v.note));
      for (const note of pitches) emit({ ...event, note });
    } else {
      emit(event);
      if (event.type === 'sustain' && port) {
        port.pedal = event.value >= 0.5;
        if (!port.pedal) for (const [id, gesture] of port.keys) if (gesture.released) port.keys.delete(id);
      }
    }
    if (port && !port.pedal && !port.keys.size) this.ports.delete(source);
  }
}
