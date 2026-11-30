import { MPE_KEYUP_TAG } from '../loop/mpeFile';
import { mpeParts, mpeWindowReader } from './mpeImport';
import { LOCATOR_LIMIT, LOCATOR_MIDI_TAG } from '../studio/locators';
import type { MeterMarker } from '../studio/conductor';
import type { SceneBoundary } from '../studio/continuity';
// Read Standard MIDI File type 0/1 into an editable, bounded 4/4 phrase.
import {
  parsePhrase,
  type Bars,
  type Layer,
  type Phrase,
  type TimedEvent,
  MAX_EVENTS,
  MAX_LAYERS,
} from '../loop/phrase';
import { EXPORT_CC } from '../loop/midiFile';
import type { ControlTarget, PerformanceEvent } from '../model/types';

export const MAX_MIDI_FILE = 4 * 1024 * 1024;
export type MidiMessage = {
  beat: number;
  channel: number;
  kind: number;
  a: number;
  b: number;
  port?: number;
  keyUpBeat?: number;
  automation?: ControlTarget;
  value?: number;
};
export interface MidiPart {
  /** Sources with independently addressable note durations, including Live clips. */
  identifiedNotes?: TimedEvent[];
  drumKit?: boolean;
  mpeEvents?: TimedEvent[];
  mpeManager?: number;
  index?: number;
  port?: number;
  automationCCs?: number[];
  name: string;
  messages: MidiMessage[];
}
export interface MidiSong {
  parts: MidiPart[];
  tempos: { beat: number; bpm: number }[];
  meters?: MeterMarker[];
  ppq?: number;
  invalidTempoEvents?: boolean;
  invalidMeterEvents?: boolean;
  beats: number;
  loopEnd: number | null;
  varyingMeter: boolean;
  ignoredSysex?: number;
  locators?: { name: string; beat: number }[];
  locatorOverflow?: boolean;
}
class Reader {
  pos = 0;
  constructor(private bytes: Uint8Array) {}
  get remaining() {
    return this.bytes.length - this.pos;
  }
  byte() {
    if (!this.remaining) throw Error('The MIDI file ends inside an event.');
    return this.bytes[this.pos++];
  }
  take(n: number) {
    if (n > this.remaining) throw Error('The MIDI file contains an incomplete track.');
    const v = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return v;
  }
  int(n: number) {
    let value = 0;
    for (let i = 0; i < n; i++) value = value * 256 + this.byte();
    return value;
  }
  delta() {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.byte();
      v = v * 128 + (b & 127);
      if (b < 128) return v;
    }
    throw Error('Invalid MIDI event length.');
  }
}
const decoder = new TextDecoder();
type ParsedMidiSong = MidiSong & { meters: MeterMarker[]; ppq: number };
export function readMidi(bytes: Uint8Array): ParsedMidiSong {
  if (bytes.length > MAX_MIDI_FILE) throw Error('Choose a MIDI file smaller than 4 MiB.');
  const r = new Reader(bytes);
  if (decoder.decode(r.take(4)) !== 'MThd')
    throw Error('Choose a Standard MIDI File (.mid or .midi).');
  const header = new Reader(r.take(r.int(4)));
  const format = header.int(2),
    tracks = header.int(2),
    ppq = header.int(2);
  if ((format !== 0 && format !== 1) || !tracks || tracks > 256 || (format === 0 && tracks !== 1))
    throw Error('Use MIDI type 0 or 1 with up to 256 tracks.');
  if (!ppq || ppq & 0x8000) throw Error('Use a MIDI file timed in beats (PPQ).');
  const song: ParsedMidiSong = {
    parts: [],
    tempos: [],
    meters: [],
    ppq,
    beats: 0,
    loopEnd: null,
    varyingMeter: false,
  };
  let count = 0;
  for (let i = 0; i < tracks; i++) {
    if (decoder.decode(r.take(4)) !== 'MTrk') throw Error('Missing MIDI track header.');
    const t = new Reader(r.take(r.int(4)));
    const part: MidiPart = { index: i, name: 'Track ' + (i + 1), messages: [] };
    let locatorTagTick = -1;
    let keyUp: { tick:number; beat:number; channel:number; note:number } | undefined;
    let ticks = 0,
      running = 0;
    while (t.remaining) {
      if (++count > 200000) throw Error('This MIDI file has more than 200,000 events.');
      ticks += t.delta();
      const beat = ticks / ppq;
      song.beats = Math.max(song.beats, beat);
      let status = t.byte(),
        first = -1;
      if (status < 128) {
        first = status;
        status = running;
        if (!status) throw Error('Invalid MIDI running status.');
      }
      if (status === 0xff) {
        running = 0;
        const type = t.byte(),
          data = t.take(t.delta());
        if (type === 0x21 && data.length === 1) part.port = data[0];
        if (type === 1 && data.length <= 1024) {
          const labels = decoder.decode(data);
          if (labels === LOCATOR_MIDI_TAG) locatorTagTick = ticks;
          if (labels.startsWith(MPE_KEYUP_TAG)) {
            const match = /^(\d{1,2}),(\d{1,3}),(\d{1,10})$/.exec(labels.slice(MPE_KEYUP_TAG.length));
            if (match && Number(match[3]) <= ticks)
              keyUp = {tick:ticks, beat:Number(match[3])/ppq, channel:Number(match[1]), note:Number(match[2])};
          }
          if (labels.startsWith('CC'))
            part.automationCCs = Array.from(labels.matchAll(/CC(\d+)=([a-zA-Z]+)/g))
              .filter(
                ([, cc, target]) =>
                  Object.hasOwn(EXPORT_CC, target) &&
                  (EXPORT_CC[target as ControlTarget] === Number(cc) || (target === 'cutoff' && Number(cc) === 14)),
              )
              .map(([, cc]) => Number(cc));
        }
        if (type === 3) part.name = decoder.decode(data.subarray(0, 96));
        if (type === 6) {
          const label = decoder
            .decode(data.subarray(0, 320))
            .replace(/[\u0000-\u001f\u007f]/g, ' ')
            .trim()
            .slice(0, 80);
          if (label === 'Loop end' && beat > 0) song.loopEnd = beat;
          // A conductor printed by Studio includes generated scene labels.
          // Only authored locators return as editable bookmarks on a round trip.
          if (label && (part.name !== 'CHROMAFORGE arrangement' || locatorTagTick === ticks)) {
            const locators = (song.locators ??= []);
            if (locators.length < LOCATOR_LIMIT) locators.push({ name: label, beat });
            else song.locatorOverflow = true;
          }
          locatorTagTick = -1;
        }
        if (type === 0x51) {
          const us = data.length === 3 ? data[0] * 65536 + data[1] * 256 + data[2] : 0;
          if (us) song.tempos.push({ beat, bpm: 60000000 / us });
          else song.invalidTempoEvents = true;
        }
        if (type === 0x58) {
          if (data.length !== 4 || !data[0] || data[1] > 7 || !data[3])
            song.invalidMeterEvents = true;
          else {
            song.meters.push({
              beat,
              numerator: data[0],
              denominator: 2 ** data[1],
              clocksPerClick: data[2],
              thirtySecondsPerQuarter: data[3],
            });
            if (data[0] !== 4 || data[1] !== 2) song.varyingMeter = true;
          }
        }
        if (type === 0x2f) break;
      } else if (status === 0xf0 || status === 0xf7) {
        running = 0;
        t.take(t.delta());
        song.ignoredSysex = (song.ignoredSysex ?? 0) + 1;
      } else {
        if (status >= 0xf0) throw Error('Unsupported MIDI system event in the file.');
        running = status;
        const kind = status >> 4,
          channel = status & 15;
        const a = first >= 0 ? first : t.byte(),
          b = kind === 12 || kind === 13 ? 0 : t.byte();
        if (a > 127 || b > 127) throw Error('Invalid MIDI channel data.');
        part.messages.push({
          beat,
          channel,
          kind,
          a,
          b,
          ...(part.port ? { port: part.port } : {}),
          ...(keyUp && keyUp.tick === ticks && keyUp.channel === channel && keyUp.note === a &&
            (kind === 8 || (kind === 9 && b === 0)) ? {keyUpBeat:keyUp.beat} : {}),
        });
        keyUp = undefined;
      }
    }
    if (part.messages.length) song.parts.push(part);
  }
  if (!song.parts.some((p) => p.messages.some((m) => m.kind === 9 && m.b > 0)))
    throw Error('The file contains no played notes.');
  song.tempos.sort((a, b) => a.beat - b.beat);
  song.meters.sort((a, b) => a.beat - b.beat);
  return song;
}

const controlByCC = new Map(
  Object.entries(EXPORT_CC).map(([target, cc]) => [cc, target as ControlTarget]),
);
export function suggestedLength(song: MidiSong): Bars {
  const end = song.loopEnd ?? song.beats;
  return ([1, 2, 4, 8] as const).find((b) => b * 4 + 1e-6 >= end) ?? 8;
}
export function importMidiWindow(song: MidiSong, startBar: number, bars: Bars): Phrase {
  if (!Number.isInteger(startBar) || startBar < 1 || !([1, 2, 4, 8] as number[]).includes(bars))
    throw Error('Invalid import range.');
  const start = (startBar - 1) * 4,
    length = bars * 4,
    end = start + length;
  const bpm = Math.max(
    30,
    Math.min(300, Math.round(song.tempos.filter((t) => t.beat <= start).at(-1)?.bpm ?? 120)),
  );
  const layers: Layer[] = [];
  let remaining = MAX_EVENTS;
  for (const [index, part] of mpeParts(song.parts).entries()) {
    const reader = midiTrackWindowReader(part, index);
    const window = reader(
      start,
      length,
      song.loopEnd !== null && Math.abs(song.loopEnd - end) < 1e-6,
      remaining,
    );
    remaining -= window.layer.events.length;
    if (window.layer.events.length) layers.push(window.layer);
  }
  if (layers.length > MAX_LAYERS)
    throw Error(
      'This selection exceeds 24 active MIDI tracks. Export a smaller selection from your DAW.',
    );
  if (!layers.some((l) => l.events.some((e) => e.event.type === 'noteOn')))
    throw Error('No notes in that range. Choose a different starting bar.');
  return parsePhrase({ bpm, bars, quantize: 'off', countIn: false, metronome: false, layers });
}

/** Consume one source in order. Song imports reuse the cursor, controller state,
 * and held-key queues across consecutive scenes. Boundary cleanup never changes
 * the file-side state needed by the following window. */
export function midiTrackWindowReader(part: MidiPart, pi: number) {
  if(part.mpeEvents)return mpeWindowReader(part,pi);
  type Attack = Extract<PerformanceEvent, { type: 'noteOn' }>;
  const down = new Map<number, { notes: Attack[]; next: number }>();
  const latched = new Map<number, Attack[]>();
  function releaseKey(key: number) {
    const queue = down.get(key);
    if (!queue) return;
    const on = queue.notes[queue.next++];
    if (queue.next === queue.notes.length) down.delete(key);
    return on;
  }
  const state = new Map<string, Exclude<PerformanceEvent, { type: 'noteOn' | 'noteOff' }>>();
  const sustain = new Set<string>();

  let serial = 0,
    index = 0,
    previousEnd = 0;
  return (
    start: number,
    length: number,
    preserveTail = false,
    limit = MAX_EVENTS,
    includeEnd = false,
  ): { layer: Layer; reattacks: number; expressionChanges: boolean; boundary: SceneBoundary } => {
    if (start < previousEnd) throw Error('MIDI windows must be read in time order.');
    const end = start + length;
    previousEnd = end;
    const events: TimedEvent[] = [];
    const boundary: SceneBoundary = { seed: 0, tail: 0, releases: [] };
    const emitted = new Map<string, { source: string; note: number }>();
    let budget = 0,
      seeded = false,
      reattacks = 0,
      expressionChanges = false;
    const event = (beat: number, e: PerformanceEvent) => {
      if (++budget > limit)
        throw Error(
          limit < MAX_EVENTS
            ? 'The selection exceeds its remaining event budget. Choose fewer tracks or a shorter MIDI file.'
            : 'Choose a shorter selection. The phrase limit is 32,000 events.',
        );
      events.push({ beat, event: e });
      if (e.type === 'noteOn') emitted.set(e.id, { source: e.source, note: e.note });
      if (e.type === 'noteOff') emitted.delete(e.id);
    };
    const seed = (first = part.messages.length) => {
      if (seeded) return;
      seeded = true;
      // A window begins after the previous interval has ended. Examine just
      // the simultaneous boundary messages before re-attacking carried keys.
      // A pedal-down can keep a released key audible; a later pedal-up at this
      // same tick releases it before the selected interval actually advances.
      const lastPedalUp = new Int32Array(16).fill(-1);
      let after = first;
      while (after < part.messages.length && part.messages[after].beat === start) {
        const m = part.messages[after];
        if (m.kind === 11 && m.a === 64 && m.b < 64) lastPedalUp[m.channel] = after;
        after++;
      }
      const pedal = new Set(sustain),
        cursors = new Map<number, number>(),
        ended = new Set<string>();
      for (let i = first; i < after; i++) {
        const m = part.messages[i],
          source = 'file-' + pi + '-' + m.channel;
        if (m.kind === 11 && m.a === 64) {
          if (m.b >= 64) pedal.add(source);
          else pedal.delete(source);
        } else if (m.kind === 8 || (m.kind === 9 && m.b === 0)) {
          const key = m.channel * 128 + m.a,
            queue = down.get(key);
          if (!queue) continue;
          // Attacks at this tick are behind the previously held FIFO entries.
          const next = cursors.get(key) ?? queue.next;
          const prior = queue.notes[next];
          if (!prior) continue;
          cursors.set(key, next + 1);
          if (!pedal.has(source) || lastPedalUp[m.channel] > i) ended.add(prior.id);
        }
      }
      for (const e of state.values()) event(0, e);
      for (const q of down.values())
        for (let i = q.next; i < q.notes.length; i++) {
          if (!ended.has(q.notes[i].id)) {
            event(0, q.notes[i]);
            reattacks++;
          }
        }
      for (const [channel, notes] of latched)
        if (lastPedalUp[channel] < 0) {
          for (const on of notes) {
            reattacks++;
            event(0, on);
            event(0, { type: 'noteOff', source: on.source, id: on.id, note: on.note });
          }
        }
      boundary.seed = events.length;
    };
    for (; index < part.messages.length; index++) {
      const m = part.messages[index];
      const { beat, channel, kind, a, b } = m,
        source = 'file-' + pi + '-' + channel,
        key = channel * 128 + a;
      if (beat > end || (beat === end && (!includeEnd || (kind === 9 && b > 0)))) break;
      const inside = beat >= start;
      if (inside) seed(index);
      if (kind === 9 && b > 0) {
        const id = 'm' + ++serial,
          on = { type: 'noteOn' as const, source, note: a, velocity: b / 127, id };
        const queue = down.get(key) ?? { notes: [], next: 0 };
        queue.notes.push(on);
        down.set(key, queue);
        if (inside) event(beat - start, on);
      } else if (kind === 8 || (kind === 9 && !b)) {
        const hit = releaseKey(key);
        if (!hit) continue;
        if (sustain.has(source)) {
          const notes = latched.get(channel) ?? [];
          notes.push(hit);
          latched.set(channel, notes);
        }
        if (inside && emitted.has(hit.id))
          event(beat - start, { type: 'noteOff', source, note: a, id: hit.id });
        else if (beat === start)
          boundary.releases.push({
            before: events.length - boundary.seed,
            event: { type: 'noteOff', source, note: a, id: hit.id },
          });
      } else {
        let e: Exclude<PerformanceEvent, { type: 'noteOn' | 'noteOff' }> | undefined;
        if (m.automation)
          e = { type: 'automation', source, target: m.automation, value: m.value ?? b / 127 };
        else if (kind === 14) {
          const raw = b * 128 + a - 8192;
          e = { type: 'bend', source, value: raw / (raw < 0 ? 8192 : 8191) };
        } else if (kind === 13 || kind === 10)
          e = {
            type: 'pressure',
            source,
            value: (kind === 13 ? a : b) / 127,
            ...(kind === 10 ? { note: a } : {}),
          };
        else if (kind === 11 && a === 1) e = { type: 'mod', source, value: b / 127 };
        else if (kind === 11 && a === 64) {
          e = { type: 'sustain', source, value: b >= 64 ? 1 : 0 };
          if (b >= 64) sustain.add(source);
          else {
            sustain.delete(source);
            latched.delete(channel);
          }
        } else if (kind === 11 && part.name === 'CHROMAFORGE automation' && controlByCC.has(a))
          e = { type: 'automation', source, target: controlByCC.get(a)!, value: b / 127 };
        if (e) {
          state.set(
            source +
              '/' +
              e.type +
              (e.type === 'pressure' ? (e.note ?? 'all') : e.type === 'automation' ? e.target : ''),
            e,
          );
          if (inside) {
            expressionChanges = true;
            event(beat - start, e);
          }
        }
      }
    }
    seed();
    // Keep recorded release tails when reopening CHROMAFORGE's one-cycle export.
    if (preserveTail)
      for (; index < part.messages.length; index++) {
        const m = part.messages[index];
        if (m.beat > end + length) break;
        const source = 'file-' + pi + '-' + m.channel;
        if (m.kind === 8 || (m.kind === 9 && !m.b)) {
          const hit = releaseKey(m.channel * 128 + m.a);
          if (hit && emitted.has(hit.id))
            event(m.beat - start, { type: 'noteOff', source, id: hit.id, note: m.a });
        } else if (m.kind === 11 && m.a === 64 && m.b < 64 && sustain.delete(source))
          event(m.beat - start, { type: 'sustain', source, value: 0 });
      }
    const close = preserveTail ? Math.max(length, events.at(-1)?.beat ?? 0) : length;
    const beforeCleanup = events.length;
    for (const [id, v] of emitted) event(close, { type: 'noteOff', id, ...v });
    for (const source of sustain) event(close, { type: 'sustain', source, value: 0 });

    boundary.tail = events.length - beforeCleanup;
    return { boundary, layer: { id: 'midi-track-' + pi, events }, reattacks, expressionChanges };
  };
}
