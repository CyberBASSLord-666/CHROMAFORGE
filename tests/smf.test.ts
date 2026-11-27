import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PerformanceEvent } from '../src/model/types';
import { emptyPhrase, type Phrase, type TimedEvent } from '../src/loop/phrase';
import { encodeMidiFile } from '../src/loop/midiFile';

// Parse the length-delimited file as bytes, independently of the writer.
type Message = { tick: number; status: number; meta?: number; bytes: number[] };
function readFile(raw: Uint8Array) {
  const data = Buffer.from(raw);
  assert.equal(data.toString('ascii', 0, 4), 'MThd');
  assert.equal(data.readUInt32BE(4), 6);
  assert.equal(data.readUInt16BE(8), 1);
  const count = data.readUInt16BE(10),
    ppq = data.readUInt16BE(12);
  let at = 14;
  const tracks: Message[][] = [];
  function vlq() {
    let number = 0;
    for (let i = 0; i < 4; i++) {
      const v = data.readUInt8(at++);
      number = number * 128 + (v & 127);
      if (!(v & 128)) return number;
    }
    throw new Error('Invalid variable length quantity');
  }
  for (let i = 0; i < count; i++) {
    assert.equal(data.toString('ascii', at, at + 4), 'MTrk');
    const end = at + 8 + data.readUInt32BE(at + 4);
    at += 8;
    const messages: Message[] = [];
    let tick = 0;
    while (at < end) {
      tick += vlq();
      const status = data.readUInt8(at++),
        message: Message = { tick, status, bytes: [] };
      let length = 0;
      if (status === 255) {
        message.meta = data.readUInt8(at++);
        length = vlq();
      } else {
        assert.ok(status >= 0x80 && status <= 0xef);
        length = status >> 4 === 13 || status >> 4 === 12 ? 1 : 2;
      }
      message.bytes = Array.from(data.subarray(at, at + length));
      at += length;
      if (status !== 255) assert.ok(message.bytes.every((b) => b < 128));
      messages.push(message);
    }
    assert.equal(at, end);
    assert.deepEqual(messages.at(-1)?.bytes, []);
    assert.equal(messages.at(-1)?.meta, 47);
    tracks.push(messages);
  }
  assert.equal(at, data.length);
  return { ppq, tracks };
}
const e = (beat: number, event: PerformanceEvent): TimedEvent => ({ beat, event });
const on = (beat: number, id: string, note = 60, source = 'keys') =>
  e(beat, { type: 'noteOn', note, id, source, velocity: 0.6 });
const off = (beat: number, id: string, note = 60, source = 'keys') =>
  e(beat, { type: 'noteOff', note, id, source });
const phrase = (...events: TimedEvent[]): Phrase => ({
  ...emptyPhrase(),
  bars: 1,
  bpm: 150,
  layers: [{ id: 'a', events }],
});
const ch = (rows: Message[]) => rows.filter((m) => m.status !== 255);
const channelMessages = (rows: Message[]) => ch(rows).map((m) => [m.tick, m.status, ...m.bytes]);

test('SMF includes tempo, meter, an exact loop marker and the audible spill beyond it', () => {
  const file = readFile(
    encodeMidiFile(
      phrase(
        on(3.75, 'a', 64),
        off(4.25, 'a', 64),
        e(3.8, { type: 'sustain', source: 'keys', value: 1 }),
        e(4.5, { type: 'sustain', source: 'keys', value: 0 }),
      ),
    ),
  );
  assert.equal(file.ppq, 960);
  const [conductor, performance] = file.tracks;
  assert.deepEqual(conductor.find((m) => m.meta === 0x51)?.bytes, [6, 26, 128]);
  assert.deepEqual(conductor.find((m) => m.meta === 0x58)?.bytes, [4, 2, 24, 8]);
  assert.deepEqual(
    conductor.filter((m) => m.meta === 6).map((m) => [m.tick, Buffer.from(m.bytes).toString()]),
    [
      [0, 'Loop start'],
      [3840, 'Loop end'],
    ],
  );
  for (const track of file.tracks) assert.equal(track.at(-1)?.tick, 4320);
  assert.deepEqual(channelMessages(performance), [
    [3600, 0x90, 64, 76],
    [3648, 0xb0, 64, 127],
    [4080, 0x80, 64, 64],
    [4320, 0xb0, 64, 0],
  ]);
});
test('SMF retains bend endpoints, sensitivity, modulation, poly pressure and channel pressure', () => {
  const data = phrase(
    on(0, 'a'),
    off(2, 'a'),
    ...[-1, 0, 1].map((value, i) => e(0.25 + i / 4, { type: 'bend', source: 'keys', value })),
    e(1, { type: 'mod', source: 'keys', value: 0.5 }),
    e(1.25, { type: 'pressure', source: 'keys', value: 1 }),
    e(1.5, { type: 'pressure', source: 'keys', note: 60, value: 0.25 }),
  );
  const [, performance] = readFile(encodeMidiFile(data, 7.5)).tracks;
  const messages = channelMessages(performance);
  assert.deepEqual(messages.slice(0, 6), [
    [0, 0xb0, 101, 0],
    [0, 0xb0, 100, 0],
    [0, 0xb0, 6, 7],
    [0, 0xb0, 38, 50],
    [0, 0xb0, 101, 127],
    [0, 0xb0, 100, 127],
  ]);
  assert.deepEqual(messages.slice(6), [
    [0, 0x90, 60, 76],
    [240, 0xe0, 0, 0],
    [480, 0xe0, 0, 64],
    [720, 0xe0, 127, 127],
    [960, 0xb0, 1, 64],
    [1200, 0xd0, 127],
    [1440, 0xa0, 60, 32],
    [1920, 0x80, 60, 64],
  ]);
});
test('SMF separates nested unisons, sustain-latched unisons and independently expressive overdubs', () => {
  const data = phrase(
    on(0, 'a'),
    on(0.25, 'b'),
    off(0.5, 'b'),
    off(1, 'a'),
    e(1.25, { type: 'sustain', source: 'keys', value: 1 }),
    on(1.5, 'c'),
    off(1.75, 'c'),
    on(2, 'd'),
    off(2.25, 'd'),
    e(2.5, { type: 'sustain', source: 'keys', value: 0 }),
    e(2.75, { type: 'pressure', source: 'keys', value: 1 }),
  );
  data.layers.push({ id: 'overdub', events: [on(0, 'e'), off(1, 'e')] });
  const [, a, b, c] = readFile(encodeMidiFile(data)).tracks;
  assert.deepEqual(
    ch(a)
      .filter((m) => m.status === 0x90)
      .map((m) => m.tick),
    [0, 1440],
  );
  assert.deepEqual(
    ch(b)
      .filter((m) => m.status === 0x91)
      .map((m) => m.tick),
    [240, 1920],
  );
  assert.deepEqual(
    ch(c)
      .filter((m) => m.status === 0x92)
      .map((m) => m.tick),
    [0],
  );
  assert.equal(ch(a).filter((m) => m.status === 0xd0).length, 1);
  assert.equal(ch(b).filter((m) => m.status === 0xd1).length, 1);
});
test('SMF isolates instrument-wide automation, embeds its mapping and allocates extra ports', () => {
  const data = phrase(
    e(0, { type: 'automation', source: 'surface', target: 'heat', value: 0 }),
    e(0.5, { type: 'automation', source: 'surface', target: 'heat', value: 1 }),
    e(0.75, { type: 'automation', source: 'keys', target: 'cutoff', value: 0.5 }),
  );
  for (let n = 0; n < 15; n++)
    data.layers.push({ id: String(n), events: [on(0.5, 'a'), off(1, 'a')] });
  const file = readFile(encodeMidiFile(data));
  const automation = file.tracks[1];
  assert.deepEqual(channelMessages(automation), [
    [0, 0xbf, 16, 0],
    [480, 0xbf, 16, 127],
    [720, 0xbf, 74, 64],
  ]);
  assert.match(
    Buffer.from(automation.find((m) => m.meta === 1)!.bytes).toString(),
    /CC16=heat, CC74=cutoff/,
  );
  const portChannels = file.tracks
    .slice(2)
    .map((track) => [track.find((m) => m.meta === 0x21)!.bytes[0], ch(track)[0].status & 15]);
  assert.ok(portChannels.every(([, channel]) => channel !== 9 && channel !== 15));
  assert.equal(new Set(portChannels.map((x) => x.join('/'))).size, 15);
  assert.deepEqual(portChannels.at(-1), [1, 0]);
});
test('SMF preserves very short notes and rejects broken projects before initiating download', () => {
  const input = phrase(
    on(0.2, 'tap'),
    off(0.200001, 'tap'),
    on(0.200002, 'tap'),
    off(0.200005, 'tap'),
  );
  const [, a, b] = readFile(encodeMidiFile(input)).tracks;
  assert.deepEqual(
    ch(a).map((m) => m.tick),
    [192, 193],
  );
  assert.deepEqual(
    ch(b).map((m) => m.tick),
    [192, 193],
  );
  assert.throws(() => encodeMidiFile(phrase(on(0, 'unclosed'))), /unclosed/);
  assert.throws(() => encodeMidiFile(emptyPhrase()), /Record a phrase/);
});
