import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMidi, writeMidi, type MidiData, type MidiEvent } from 'midi-file';
import { readMidi, importMidiWindow, MAX_MIDI_FILE } from '../src/composer/midiImport';
import { buildStudioSong, previewMidiSong } from '../src/composer/songImport';
import { collectNotes } from '../src/editor/sequence';
import { noteSpans } from '../src/loop/phrase';
import { nativePerformance } from '../src/native/performance';
import { readFile } from './read-midi';

// These inputs are encoded by the pinned third-party codec, without using
// CHROMAFORGE's Track, VLQ writer, MIDI encoder or wire-message helpers.
const end = (deltaTime = 0): MidiEvent => ({ type: 'endOfTrack', deltaTime });
const byteText = (text: string) => Buffer.from(text, 'utf8').toString('latin1');
function external(tracks: MidiEvent[][], format: MidiData['header']['format'] = 1) {
  return Uint8Array.from(writeMidi(
    { header: { format, numTracks: tracks.length, ticksPerBeat: 480 }, tracks },
    { running: true, useByte9ForNoteOff: true },
  ));
}

test('independent export reader keeps raw status, bend endpoints and UTF-8 metadata bytes', () => {
  const bytes = external([[
    { type: 'trackName', text: byteText('Clair de lune · 鍵盤'), deltaTime: 0 },
    { type: 'portPrefix', port: 3, deltaTime: 0 },
    { type: 'setTempo', microsecondsPerBeat: 625000, deltaTime: 0 },
    { type: 'timeSignature', numerator: 7, denominator: 8, metronome: 36, thirtyseconds: 8, deltaTime: 0 },
    { type: 'marker', text: byteText('Entrée'), deltaTime: 0 },
    { type: 'unknownMeta', metatypeByte: 0x7a, data: [0, 128, 255], deltaTime: 0 },
    { type: 'programChange', channel: 2, programNumber: 33, deltaTime: 0 },
    { type: 'controller', channel: 2, controllerType: 1, value: 77, deltaTime: 0 },
    { type: 'noteOn', channel: 2, noteNumber: 60, velocity: 91, deltaTime: 0 },
    { type: 'noteOn', channel: 2, noteNumber: 64, velocity: 73, deltaTime: 120 },
    { type: 'noteOff', channel: 2, noteNumber: 60, velocity: 0, deltaTime: 120 },
    { type: 'noteOff', channel: 2, noteNumber: 64, velocity: 45, deltaTime: 240 },
    { type: 'channelAftertouch', channel: 2, amount: 70, deltaTime: 0 },
    { type: 'noteAftertouch', channel: 2, noteNumber: 60, amount: 90, deltaTime: 0 },
    { type: 'pitchBend', channel: 2, value: -8192, deltaTime: 0 },
    { type: 'pitchBend', channel: 2, value: 0, deltaTime: 120 },
    { type: 'pitchBend', channel: 2, value: 8191, deltaTime: 120 },
    end(240),
  ]]);
  const decoded = parseMidi(bytes).tracks[0];
  assert.ok(decoded.some((event) => 'running' in event && event.running));
  assert.ok(decoded.some((event) => event.type === 'noteOff' && event.byte9));
  const { ppq, tracks: [track] } = readFile(bytes);
  assert.equal(ppq, 480);
  assert.deepEqual(track.filter((m) => m.status !== 255).map((m) => [m.tick, m.status, ...m.bytes]), [
    [0, 0xc2, 33], [0, 0xb2, 1, 77], [0, 0x92, 60, 91], [120, 0x92, 64, 73],
    [240, 0x92, 60, 0], [480, 0x82, 64, 45], [480, 0xd2, 70], [480, 0xa2, 60, 90],
    [480, 0xe2, 0, 0], [600, 0xe2, 0, 64], [720, 0xe2, 127, 127],
  ]);
  assert.deepEqual(track.find((m) => m.meta === 3)?.bytes, [...Buffer.from('Clair de lune · 鍵盤')]);
  assert.deepEqual(track.find((m) => m.meta === 6)?.bytes, [...Buffer.from('Entrée')]);
  assert.deepEqual(track.find((m) => m.meta === 0x21)?.bytes, [3]);
  assert.deepEqual(track.find((m) => m.meta === 0x51)?.bytes, [9, 137, 104]);
  assert.deepEqual(track.find((m) => m.meta === 0x58)?.bytes, [7, 3, 36, 8]);
  assert.deepEqual(track.find((m) => m.meta === 0x7a)?.bytes, [0, 128, 255]);
  assert.equal(track.at(-1)?.tick, 960);
  assert.throws(() => readFile(bytes.subarray(0, bytes.length - 1)));
  assert.throws(() => readFile(Uint8Array.from([...bytes, 0])));
});

test('third-party SMF 0 running status imports bank/program, repeated notes and pedal with exact identity', () => {
  const bytes = external([[
    { type: 'trackName', text: byteText('Étranger'), deltaTime: 0 },
    { type: 'setTempo', microsecondsPerBeat: 500000, deltaTime: 0 },
    { type: 'controller', channel: 0, controllerType: 0, value: 5, deltaTime: 0 },
    { type: 'controller', channel: 0, controllerType: 32, value: 7, deltaTime: 0 },
    { type: 'programChange', channel: 0, programNumber: 33, deltaTime: 0 },
    { type: 'noteOn', channel: 0, noteNumber: 60, velocity: 80, deltaTime: 0 },
    { type: 'noteOn', channel: 0, noteNumber: 60, velocity: 111, deltaTime: 120 },
    { type: 'controller', channel: 0, controllerType: 64, value: 127, deltaTime: 120 },
    { type: 'noteOff', channel: 0, noteNumber: 60, velocity: 0, deltaTime: 120 },
    { type: 'noteOff', channel: 0, noteNumber: 60, velocity: 0, deltaTime: 120 },
    { type: 'controller', channel: 0, controllerType: 64, value: 0, deltaTime: 120 },
    end(360),
  ]], 0);
  const decoded = parseMidi(bytes).tracks[0];
  assert.ok(decoded.filter((event) => 'running' in event && event.running).length >= 3);
  const song = readMidi(bytes);
  assert.equal(song.parts[0].name, 'Étranger');
  assert.deepEqual(song.parts[0].messages.filter((m) => m.kind === 9 && m.b === 0).map((m) => m.beat), [.75, 1]);
  const layer = importMidiWindow(song, 1, 1).layers[0];
  assert.deepEqual(noteSpans(layer.events), [
    { beat: 0, note: 60, velocity: 80 / 127, end: .75 },
    { beat: .25, note: 60, velocity: 111 / 127, end: 1 },
  ]);
  const events = layer.events.map((row) => row.event);
  const ons = events.filter((event) => event.type === 'noteOn');
  const offs = events.filter((event) => event.type === 'noteOff');
  assert.deepEqual(offs.map((event) => event.id), ons.map((event) => event.id));
  assert.notEqual(ons[0].id, ons[1].id);
  assert.deepEqual(layer.events.flatMap((row) => row.event.type === 'sustain' ? [[row.beat, row.event.value]] : []), [[.5, 1], [1.25, 0]]);
  const preview = previewMidiSong(bytes);
  const { studio } = buildStudioSong(preview, preview.parts, 120);
  assert.deepEqual(studio.tracks[0].midiProgram, { program: 33, bankMsb: 5, bankLsb: 7 });
});

test('third-party SMF 1 conductor gives independent native event times across a tempo change', () => {
  const bytes = external([[
    { type: 'trackName', text: 'External conductor', deltaTime: 0 },
    { type: 'setTempo', microsecondsPerBeat: 500000, deltaTime: 0 },
    { type: 'timeSignature', numerator: 3, denominator: 4, metronome: 24, thirtyseconds: 8, deltaTime: 0 },
    { type: 'marker', text: byteText('Entrée'), deltaTime: 0 },
    { type: 'setTempo', microsecondsPerBeat: 1000000, deltaTime: 480 },
    end(960),
  ], [
    { type: 'portPrefix', port: 0, deltaTime: 0 },
    { type: 'noteOn', channel: 2, noteNumber: 60, velocity: 86, deltaTime: 0 },
    { type: 'controller', channel: 2, controllerType: 64, value: 127, deltaTime: 480 },
    { type: 'channelAftertouch', channel: 2, amount: 71, deltaTime: 0 },
    { type: 'pitchBend', channel: 2, value: 4096, deltaTime: 0 },
    { type: 'noteOff', channel: 2, noteNumber: 60, velocity: 0, deltaTime: 480 },
    { type: 'controller', channel: 2, controllerType: 64, value: 0, deltaTime: 480 },
    end(),
  ]]);
  const song = readMidi(bytes);
  assert.deepEqual(song.tempos, [{ beat: 0, bpm: 120 }, { beat: 1, bpm: 60 }]);
  assert.deepEqual(song.locators, [{ name: 'Entrée', beat: 0 }]);
  assert.deepEqual(song.meters, [{ beat: 0, numerator: 3, denominator: 4, clocksPerClick: 24, thirtySecondsPerQuarter: 8 }]);
  const performance = nativePerformance(bytes, .25);
  assert.deepEqual(performance.midi, [
    { time: 0, bytes: [0x92, 60, 86] },
    { time: .5, bytes: [0xb2, 64, 127] },
    { time: .5, bytes: [0xd2, 71] },
    { time: .5, bytes: [0xe2, 0, 96] },
    { time: 1.5, bytes: [0x92, 60, 0] },
    { time: 2.5, bytes: [0xb2, 64, 0] },
  ]);
  assert.equal(performance.duration, 2.75);
});

test('third-party upper-zone MPE file keeps per-note expression and explicit port identity', () => {
  const bytes = external([[
    { type: 'portPrefix', port: 1, deltaTime: 0 },
    { type: 'controller', channel: 15, controllerType: 101, value: 0, deltaTime: 0 },
    { type: 'controller', channel: 15, controllerType: 100, value: 6, deltaTime: 0 },
    { type: 'controller', channel: 15, controllerType: 6, value: 2, deltaTime: 0 },
    { type: 'controller', channel: 15, controllerType: 101, value: 127, deltaTime: 0 },
    { type: 'controller', channel: 15, controllerType: 100, value: 127, deltaTime: 0 },
    { type: 'noteOn', channel: 14, noteNumber: 60, velocity: 90, deltaTime: 0 },
    { type: 'noteOn', channel: 13, noteNumber: 60, velocity: 110, deltaTime: 0 },
    { type: 'pitchBend', channel: 14, value: 4096, deltaTime: 120 },
    { type: 'channelAftertouch', channel: 13, amount: 94, deltaTime: 0 },
    { type: 'controller', channel: 14, controllerType: 74, value: 99, deltaTime: 120 },
    { type: 'noteOff', channel: 14, noteNumber: 60, velocity: 0, deltaTime: 240 },
    { type: 'noteOff', channel: 13, noteNumber: 60, velocity: 0, deltaTime: 240 },
    end(240),
  ]]);
  const song = readMidi(bytes);
  assert.equal(song.parts[0].port, 1);
  const phrase = importMidiWindow(song, 1, 1);
  assert.equal(phrase.layers.length, 1);
  const [a, b] = collectNotes(phrase.layers[0]);
  assert.notEqual(a.id, b.id);
  assert.deepEqual([a.pitch, a.length, b.pitch, b.length], [60, 1, 60, 1.5]);
  const pitch = a.expression.find((point) => point.dimension === 'pitch' && point.offset === .25);
  assert.ok(pitch && Math.abs(pitch.value - 24) < .01);
  assert.equal(a.expression.find((point) => point.dimension === 'slide' && point.offset === .5)?.value, 99 / 127);
  assert.equal(b.expression.find((point) => point.dimension === 'pressure' && point.offset === .25)?.value, 94 / 127);
  // Each note has neutral expression seeds at its onset. Later controls must
  // stay on the member that received them, rather than leak to the unison.
  assert.ok(!a.expression.some((point) => point.dimension === 'pressure' && point.offset > 0));
  assert.ok(!b.expression.some((point) => point.dimension === 'slide' && point.offset > 0));
  assert.throws(() => nativePerformance(bytes, 0), /single MIDI port/);
});

test('third-party codec inputs retain production format, size, track, channel-data and SysEx boundaries', () => {
  const notes: MidiEvent[] = [
    { type: 'noteOn', channel: 0, noteNumber: 60, velocity: 80, deltaTime: 0 },
    { type: 'noteOff', channel: 0, noteNumber: 60, velocity: 0, deltaTime: 480 },
    end(),
  ];
  const valid = external([notes]);
  assert.throws(() => readMidi(external([notes], 2)), /type 0 or 1/);
  assert.throws(() => readMidi(external(Array.from({ length: 257 }, () => notes))), /256 tracks/);
  const oversized = new Uint8Array(MAX_MIDI_FILE + 1);
  oversized.set(valid);
  assert.throws(() => readMidi(oversized), /smaller than 4 MiB/);
  assert.throws(() => readMidi(valid.subarray(0, valid.length - 1)), /incomplete track/);
  const invalidChannel = external([[
    { type: 'noteOn', channel: 0, noteNumber: 128, velocity: 80, deltaTime: 0 }, ...notes.slice(1),
  ]]);
  assert.throws(() => readMidi(invalidChannel), /Invalid MIDI channel data/);
  const sysex = external([[{ type: 'sysEx', data: [0x7d, 1, 0xf7], deltaTime: 0 }, ...notes]]);
  assert.equal(readMidi(sysex).ignoredSysex, 1);
  assert.throws(() => nativePerformance(sysex, 0), /without SysEx/);
});
