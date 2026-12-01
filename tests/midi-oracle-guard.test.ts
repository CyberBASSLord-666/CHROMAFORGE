import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMidi, writeMidi } from 'midi-file';
import { finishMidi, Track } from '../src/loop/smf';
import { readFile } from './read-midi';

// Literal wire fixtures deliberately bypass both SMF writers so malformed
// data cannot be normalized before it reaches the export oracle.
function rawTrack(body: number[]) {
  const header = Buffer.from([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 1, 1, 0xe0,
    0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 0,
  ]); // SMF 1, one track, 480 ticks per quarter note.
  header.writeUInt32BE(body.length, 18);
  return Buffer.concat([header, Buffer.from(body)]);
}

test('export oracle rejects an invalid pitch-bend byte even when the codec normalizes its value', () => {
  const malformed = rawTrack([0, 0xe0, 0x80, 0, 0, 0xff, 0x2f, 0]);
  const normalized = rawTrack([0, 0xe0, 0, 1, 0, 0xff, 0x2f, 0]);
  assert.deepEqual(Buffer.from(writeMidi(parseMidi(malformed))), normalized);
  assert.throws(() => readFile(malformed), /exact-wire round trip/);
  assert.deepEqual(readFile(normalized).tracks[0][0], {
    tick: 0, status: 0xe0, bytes: [0, 1],
  });
});

test('export oracle rejects a five-byte zero delta that the codec reduces to a single zero byte', () => {
  const malformed = rawTrack([0x80, 0x80, 0x80, 0x80, 0, 0xff, 0x2f, 0]);
  const normalized = rawTrack([0, 0xff, 0x2f, 0]);
  assert.deepEqual(Buffer.from(writeMidi(parseMidi(malformed))), normalized);
  assert.throws(() => readFile(malformed), /exact-wire round trip/);
  assert.equal(readFile(normalized).tracks[0][0].tick, 0);
});

test('export oracle accepts the four-byte delta maximum and rejects a larger decoded delta before encoding', () => {
  const maximum = rawTrack([0xff, 0xff, 0xff, 0x7f, 0xff, 0x2f, 0]);
  assert.equal(readFile(maximum).tracks[0][0].tick, 0x0fffffff);
  const excessive = rawTrack([0x81, 0x80, 0x80, 0x80, 0, 0xff, 0x2f, 0]);
  assert.equal(parseMidi(excessive).tracks[0][0].deltaTime, 0x10000000);
  assert.throws(() => readFile(excessive), /MIDI delta exceeds the four-byte range/);
});

test('production SMF writer already rejects excessive deltas and retains the valid maximum', () => {
  const track = new Track();
  assert.throws(() => track.event(0x10000000, [0x90, 60, 80]), /Invalid MIDI event time/);
  track.event(0x0fffffff, [0x90, 60, 80]);
  track.event(0x0fffffff, [0x80, 60, 64]);
  const exported = readFile(finishMidi([track.finish(0x0fffffff)]));
  assert.deepEqual(exported.tracks[0].map((event) => event.tick), [0x0fffffff, 0x0fffffff, 0x0fffffff]);
});
