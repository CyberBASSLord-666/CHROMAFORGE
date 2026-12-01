import assert from 'node:assert/strict';
import { parseMidi, writeMidi, type MidiEvent } from 'midi-file';

// Independent SMF codec for export assertions. Keep only container framing and
// the legacy test view here; production's bounded import parser stays separate.
// This helper requires canonical CHROMAFORGE exports, not arbitrary valid SMFs:
// nonminimal VLQs and normalized time-signature encodings fail exact comparison.
export type Message = { tick: number; status: number; meta?: number; bytes: number[] };
function message(event: MidiEvent, tick: number): Message {
  const meta = (kind: number, bytes: number[]): Message => ({ tick, status: 255, meta: kind, bytes });
  const channel = (kind: number, bytes: number[]): Message => {
    assert.ok('channel' in event && Number.isInteger(event.channel) && event.channel >= 0 && event.channel < 16);
    assert.ok(bytes.every((b) => Number.isInteger(b) && b >= 0 && b < 128));
    return { tick, status: kind | event.channel, bytes };
  };
  switch (event.type) {
    case 'noteOn': return channel(0x90, [event.noteNumber, event.velocity]);
    // midi-file classifies note-on/zero as a note-off and preserves byte9.
    // Existing wire assertions need the original status, not just its meaning.
    case 'noteOff': return channel(event.byte9 ? 0x90 : 0x80, [event.noteNumber, event.velocity]);
    case 'noteAftertouch': return channel(0xa0, [event.noteNumber, event.amount]);
    case 'controller': return channel(0xb0, [event.controllerType, event.value]);
    case 'programChange': return channel(0xc0, [event.programNumber]);
    case 'channelAftertouch': return channel(0xd0, [event.amount]);
    case 'pitchBend': {
      const value = event.value + 8192;
      return channel(0xe0, [value & 127, value >> 7]);
    }
    case 'text':
    case 'copyrightNotice':
    case 'trackName':
    case 'instrumentName':
    case 'lyrics':
    case 'marker':
    case 'cuePoint': {
      const kinds = { text: 1, copyrightNotice: 2, trackName: 3, instrumentName: 4, lyrics: 5, marker: 6, cuePoint: 7 };
      // The codec exposes byte strings. Re-encoding as UTF-8 would corrupt
      // the UTF-8 bytes our exporter already put in names and markers.
      return meta(kinds[event.type], Array.from(event.text, (c) => c.charCodeAt(0)));
    }
    case 'sequenceNumber': return meta(0, [event.number >> 8, event.number & 255]);
    case 'channelPrefix': return meta(0x20, [event.channel]);
    case 'portPrefix': return meta(0x21, [event.port]);
    case 'endOfTrack': return meta(0x2f, []);
    case 'setTempo': {
      const value = event.microsecondsPerBeat;
      return meta(0x51, [value >> 16, (value >> 8) & 255, value & 255]);
    }
    case 'smpteOffset': {
      const rate = { 24: 0, 25: 0x20, 26: undefined, 29: 0x40, 30: 0x60 }[event.frameRate];
      assert.notEqual(rate, undefined);
      return meta(0x54, [event.hour | rate!, event.min, event.sec, event.frame, event.subFrame]);
    }
    case 'timeSignature':
      return meta(0x58, [event.numerator, Math.log2(event.denominator), event.metronome, event.thirtyseconds]);
    case 'keySignature': return meta(0x59, [event.key & 255, event.scale]);
    case 'sequencerSpecific': return meta(0x7f, Array.from(event.data));
    case 'unknownMeta': return meta(event.metatypeByte, Array.from(event.data));
    default: assert.fail('Unexpected system event in an exported SMF: ' + event.type);
  }
}

export function readFile(raw: Uint8Array) {
  const data = Buffer.from(raw);
  assert.equal(data.toString('ascii', 0, 4), 'MThd');
  assert.equal(data.readUInt32BE(4), 6);
  assert.equal(data.readUInt16BE(8), 1);
  const count = data.readUInt16BE(10);
  let at = 14;
  for (let i = 0; i < count; i++) {
    assert.equal(data.toString('ascii', at, at + 4), 'MTrk');
    at += 8 + data.readUInt32BE(at + 4);
    assert.ok(at <= data.length, 'MIDI track exceeds its file');
  }
  assert.equal(at, data.length);

  const decoded = parseMidi(data);
  assert.equal(decoded.tracks.length, count);
  const ppq = decoded.header.ticksPerBeat;
  assert.ok(ppq && Number.isInteger(ppq));
  const tracks = decoded.tracks.map((events) => {
    let tick = 0;
    const messages = events.map((event) => {
      assert.ok(
        Number.isSafeInteger(event.deltaTime) && event.deltaTime >= 0 && event.deltaTime <= 0x0fffffff,
        'MIDI delta exceeds the four-byte range',
      );
      tick += event.deltaTime;
      assert.ok(Number.isSafeInteger(tick));
      return message(event, tick);
    });
    assert.deepEqual(messages.at(-1)?.bytes, []);
    assert.equal(messages.at(-1)?.meta, 47);
    return messages;
  });
  // Validate every delta before the codec's signed-shift VLQ writer runs.
  // Its defaults retain parsed running-status and byte9 choices. Comparing the
  // original bytes also rejects malformed data that parseMidi normalizes away.
  assert.ok(
    Buffer.from(writeMidi(decoded)).equals(data),
    'SMF export changes under an independent exact-wire round trip',
  );
  return { ppq, tracks };
}
