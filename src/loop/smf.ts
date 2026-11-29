import type { ControlTarget, PerformanceEvent } from '../model/types';
export const PPQ = 960;
// A versioned, explicit map keeps DAW assignments stable across app releases.
export const EXPORT_CC: Record<ControlTarget, number> = {
  heat: 16,
  motion: 17,
  space: 18,
  edge: 19,
  cutoff: 74,
  resonance: 71,
  detune: 85,
  mix: 20,
  drive: 21,
  chorus: 93,
  delay: 94,
  reverb: 91,
  lfoDepth: 77,
  volume: 7,
  sub: 22,
  noise: 23,
  filterAmount: 24,
  glide: 5,
  fmRatio: 25,
  fmIndex: 26,
  wavePosition: 27,
  stringPosition: 28,
  stringDamping: 29,
  stringDecay: 30,
  stringSympathy: 31,
};

export const ascii = (text: string) =>
  Array.from(text.replace(/[^ -~]/g, '?'), (c) => c.charCodeAt(0));
const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
export const tickAt = (beat: number) => Math.round(beat * PPQ);
const byteAt = (value: number) => Math.round(value * 127);

function vlq(value: number): number[] {
  const bytes = [value & 127];
  while ((value >>>= 7) > 0) bytes.unshift(128 | (value & 127));
  return bytes;
}

export class Track {
  private bytes: number[] = [];
  private previous = 0;
  event(tick: number, message: number[]) {
    if (!Number.isSafeInteger(tick) || tick < this.previous || tick - this.previous > 0x0fffffff)
      throw Error('Invalid MIDI event time.');
    this.bytes.push(...vlq(tick - this.previous), ...message);
    this.previous = tick;
  }
  meta(tick: number, type: number, data: number[]) {
    this.event(tick, [255, type, ...vlq(data.length), ...data]);
  }
  finish(tick: number): Uint8Array<ArrayBuffer> {
    this.meta(Math.max(this.previous, tick), 47, []);
    const chunk = new Uint8Array(8 + this.bytes.length);
    chunk.set([...ascii('MTrk'), ...u32(this.bytes.length)]);
    chunk.set(this.bytes, 8);
    return chunk;
  }
}

export type PartEvent = { tick: number; order: number; event: PerformanceEvent; gesture?: number };
export type Part = {
  source: string;
  layer: number;
  events: PartEvent[];
  lanes: PartEvent[][];
  expression: PartEvent[];
};

// MIDI 1 note-offs identify pitch and channel, while CHROMAFORGE identifies
// individual gestures. Overlapping unisons need distinct MIDI channels.
export function splitUnisons(part: Part) {
  const opened = new Map<string, { gesture: number; tick: number }>();
  let serial = 0;
  for (const item of part.events) {
    const event = item.event;
    if (event.type === 'noteOn') {
      item.gesture = ++serial;
      opened.set(event.id, { gesture: serial, tick: item.tick });
    } else if (event.type === 'noteOff') {
      const on = opened.get(event.id)!;
      item.gesture = on.gesture;
      item.tick = Math.max(on.tick + 1, item.tick);
      opened.delete(event.id);
    }
  }
  part.events.sort((a, b) => a.tick - b.tick);
  const held = new Map<number, number>();
  const nextLane = new Uint16Array(128);
  const available = new Map<number, number[]>();
  function free(note: number, lane: number) {
    const list = available.get(note);
    if (list) list.push(lane);
    else available.set(note, [lane]);
  }
  const pedalHeld: [number, number][] = [];
  let sustain = false;
  for (const [order, item] of part.events.entries()) {
    item.order = order;
    const e = item.event;
    if (e.type !== 'noteOn' && e.type !== 'noteOff') part.expression.push(item);
    if (e.type === 'noteOn') {
      const lane = available.get(e.note)?.pop() ?? nextLane[e.note]++;
      if (!part.lanes[lane]) part.lanes[lane] = [];
      part.lanes[lane].push(item);
      held.set(item.gesture!, lane);
    } else if (e.type === 'noteOff') {
      const lane = held.get(item.gesture!)!;
      held.delete(item.gesture!);
      part.lanes[lane].push(item);
      if (sustain) pedalHeld.push([e.note, lane]);
      else free(e.note, lane);
    } else if (e.type === 'sustain') {
      sustain = e.value >= 0.5;
      if (!sustain) {
        for (const [note, lane] of pedalHeld) free(note, lane);
        pedalHeld.length = 0;
      }
    }
  }
}

export function writeMessage(track: Track, item: PartEvent, channel: number) {
  const { tick, event: e } = item;
  switch (e.type) {
    case 'noteOn':
      track.event(tick, [0x90 | channel, e.note, Math.max(1, byteAt(e.velocity))]);
      break;
    case 'noteOff':
      track.event(tick, [0x80 | channel, e.note, 64]);
      break;
    case 'pressure':
      track.event(
        tick,
        e.note === undefined
          ? [0xd0 | channel, byteAt(e.value)]
          : [0xa0 | channel, e.note, byteAt(e.value)],
      );
      break;
    case 'bend': {
      const bend = 8192 + Math.round(e.value * (e.value < 0 ? 8192 : 8191));
      track.event(tick, [0xe0 | channel, bend & 127, bend >>> 7]);
      break;
    }
    case 'sustain':
      track.event(tick, [0xb0 | channel, 64, e.value >= 0.5 ? 127 : 0]);
      break;
    case 'mod':
      track.event(tick, [0xb0 | channel, 1, byteAt(e.value)]);
      break;
    case 'automation':
      track.event(tick, [0xb0 | channel, EXPORT_CC[e.target], byteAt(e.value)]);
      break;
  }
}

export function trackName(track: Track, name: string, port: number) {
  track.meta(0, 3, Array.from(new TextEncoder().encode(name)));
  track.meta(0, 0x21, [port]); // MIDI port meta-event.
}
export function partName(source: string): string {
  if (source === 'keys') return 'Keys';
  const match = /^midi:(.*):(\d+)$/.exec(source);
  return match ? 'MIDI ' + match[1].slice(0, 32) + ' ch ' + match[2] : source.slice(0, 48);
}

export function finishMidi(
  chunks: Uint8Array<ArrayBuffer>[],
  division = PPQ,
): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(division) || division < 1 || division > 32767)
    throw Error('Invalid MIDI beat division.');
  const header = [
    ...ascii('MThd'),
    0,
    0,
    0,
    6,
    0,
    1,
    chunks.length >>> 8,
    chunks.length & 255,
    division >>> 8,
    division & 255,
  ];
  const file = new Uint8Array(header.length + chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  file.set(header);
  let cursor = header.length;
  for (const chunk of chunks) {
    file.set(chunk, cursor);
    cursor += chunk.length;
  }
  return file;
}

export function conductorTrack(name: string, bpm: number) {
  const track = new Track();
  track.meta(0, 3, ascii(name));
  const tempo = Math.round(60_000_000 / bpm);
  track.meta(0, 0x51, [(tempo >>> 16) & 255, (tempo >>> 8) & 255, tempo & 255]);
  track.meta(0, 0x58, [4, 2, 24, 8]);
  return track;
}
export function setBendRange(track: Track, channel: number, bendRange: number, maximum = 24) {
  const cents = Math.round(
    (Number.isFinite(bendRange) ? Math.max(1, Math.min(maximum, bendRange)) : 2) * 100,
  );
  for (const [cc, value] of [
    [101, 0],
    [100, 0],
    [6, Math.floor(cents / 100)],
    [38, cents % 100],
    [101, 127],
    [100, 127],
  ])
    track.event(0, [0xb0 | channel, cc, value]);
}
export function writeLane(
  track: Track,
  channel: number,
  notes: PartEvent[],
  expression: PartEvent[],
) {
  let n = 0,
    c = 0;
  while (n < notes.length || c < expression.length) {
    const useNote =
      n < notes.length && (c >= expression.length || notes[n].order < expression[c].order);
    writeMessage(track, useNote ? notes[n++] : expression[c++], channel);
  }
}
