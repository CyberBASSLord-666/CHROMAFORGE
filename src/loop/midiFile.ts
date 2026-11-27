import type { ControlTarget, PerformanceEvent } from '../model/types';
import { parsePhrase, type Phrase } from './phrase';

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
};

const ascii = (text: string) => Array.from(text.replace(/[^ -~]/g, '?'), (c) => c.charCodeAt(0));
const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const tickAt = (beat: number) => Math.round(beat * PPQ);
const byteAt = (value: number) => Math.round(value * 127);

function vlq(value: number): number[] {
  const bytes = [value & 127];
  while ((value >>>= 7) > 0) bytes.unshift(128 | (value & 127));
  return bytes;
}

class Track {
  private bytes: number[] = [];
  private previous = 0;
  event(tick: number, message: number[]) {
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

type PartEvent = { tick: number; order: number; event: PerformanceEvent; gesture?: number };
type Part = {
  source: string;
  layer: number;
  events: PartEvent[];
  lanes: PartEvent[][];
  expression: PartEvent[];
};

// MIDI 1 note-offs identify pitch and channel, while CHROMAFORGE identifies
// individual gestures. Overlapping unisons need distinct MIDI channels.
function splitUnisons(part: Part) {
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

function writeMessage(track: Track, item: PartEvent, channel: number) {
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

function trackName(track: Track, name: string, port: number) {
  track.meta(0, 3, ascii(name));
  track.meta(0, 0x21, [port]); // MIDI port meta-event.
}
function partName(source: string): string {
  if (source === 'keys') return 'Keys';
  const match = /^midi:(.*):(\d+)$/.exec(source);
  return match ? 'MIDI ' + match[1].slice(0, 32) + ' ch ' + match[2] : source.slice(0, 48);
}

/** SMF 1, one pass in 4/4. Mark the nominal wrap, then let long notes/pedals
 * finish. Instrument-wide automation gets its own routable track on channel
 * 16, port 0. Each expressive stem uses a unique port/channel pair. */
export function encodeMidiFile(input: Phrase, bendRange = 2): Uint8Array<ArrayBuffer> {
  const phrase = parsePhrase(input);
  const parts: Part[] = [],
    automation: PartEvent[] = [];
  const wrap = phrase.bars * 4 * PPQ;
  let end = wrap;
  phrase.layers.forEach((layer, layerIndex) => {
    const sources = new Map<string, Part>();
    for (const { beat, event } of layer.events) {
      const item: PartEvent = { tick: tickAt(beat), order: 0, event };
      end = Math.max(end, item.tick);
      if (event.type === 'automation') {
        automation.push(item);
        continue;
      }
      let part = sources.get(event.source);
      if (!part) {
        part = {
          source: event.source,
          layer: layerIndex + 1,
          lanes: [[]],
          events: [],
          expression: [],
        };
        parts.push(part);
        sources.set(event.source, part);
      }
      part.events.push(item);
    }
  });
  if (!parts.length && !automation.length)
    throw new Error('Record a phrase before exporting MIDI.');
  for (const part of parts) {
    splitUnisons(part);
    end = Math.max(end, part.events.at(-1)!.tick);
  }
  const conductor = new Track();
  conductor.meta(0, 3, ascii('CHROMAFORGE'));
  const tempo = Math.round(60000000 / phrase.bpm);
  conductor.meta(0, 0x51, [(tempo >>> 16) & 255, (tempo >>> 8) & 255, tempo & 255]);
  conductor.meta(0, 0x58, [4, 2, 24, 8]);
  conductor.meta(0, 6, ascii('Loop start'));
  conductor.meta(wrap, 6, ascii('Loop end'));
  const chunks = [conductor.finish(end)];
  if (automation.length) {
    const track = new Track();
    trackName(track, 'CHROMAFORGE automation', 0);
    const targets = new Set(
      automation.map(
        (item) => (item.event as Extract<PerformanceEvent, { type: 'automation' }>).target,
      ),
    );
    track.meta(0, 1, ascii([...targets].map((t) => 'CC' + EXPORT_CC[t] + '=' + t).join(', ')));
    for (const item of automation.sort((a, b) => a.tick - b.tick)) writeMessage(track, item, 15);
    chunks.push(track.finish(end));
  }

  // Skip GM percussion channel 10 and reserve channel 16 for global controls.
  const melodicChannels = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14];
  let laneIndex = 0,
    fileSize = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const semitones = Number.isFinite(bendRange) ? Math.max(1, Math.min(24, bendRange)) : 2;
  const cents = Math.round(semitones * 100);
  for (const part of parts) {
    const bends = part.events.some(({ event }) => event.type === 'bend');
    for (let lane = 0; lane < part.lanes.length; lane++) {
      const port = Math.floor(laneIndex / melodicChannels.length);
      if (port > 127) throw new Error('This phrase exceeds 128 independent MIDI ports.');
      const channel = melodicChannels[laneIndex++ % melodicChannels.length];
      const track = new Track();
      trackName(
        track,
        'Layer ' +
          part.layer +
          ' - ' +
          partName(part.source) +
          (lane ? ' - unison ' + (lane + 1) : ''),
        port,
      );
      if (bends) {
        // RPN 0,0 specifies pitch-bend sensitivity in semitones and cents.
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
      // Merge the two already sorted streams, preserving same-tick playing order.
      const notes = part.lanes[lane],
        expression = part.expression;
      let n = 0,
        c = 0;
      while (n < notes.length || c < expression.length) {
        const nextIsNote =
          n < notes.length && (c >= expression.length || notes[n].order < expression[c].order);
        writeMessage(track, nextIsNote ? notes[n++] : expression[c++], channel);
      }
      const chunk = track.finish(end);
      fileSize += chunk.length;
      if (fileSize > 16 * 1024 * 1024)
        throw new Error('The expanded MIDI performance exceeds 16 MiB.');
      chunks.push(chunk);
    }
  }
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
    PPQ >>> 8,
    PPQ & 255,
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
