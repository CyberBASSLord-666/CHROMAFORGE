import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeArrangementMidi } from '../src/studio/songMidi';
import { emptyStudio, emptySteps, newTrack, type StudioState } from '../src/studio/model';
import { FACTORY_PRESETS, type PerformanceEvent } from '../src/model';
import { emptyPhrase, type TimedEvent } from '../src/loop/phrase';
import { PPQ } from '../src/loop/smf';
import { readFile } from './read-midi';
const at = (beat: number, event: PerformanceEvent): TimedEvent => ({ beat, event });
const on = (beat: number, id: string, note = 60, source = 'keys') =>
  at(beat, { type: 'noteOn', id, note, source, velocity: 0.63 });
const off = (beat: number, id: string, note = 60, source = 'keys') =>
  at(beat, { type: 'noteOff', id, note, source });
function song(events: TimedEvent[], bars: 1 | 2 = 1): StudioState {
  const s = emptyStudio();
  s.scenes = [
    { id: 'a', name: 'Rise', bars: 1 },
    { id: 'b', name: '落下', bars: 1 },
  ];
  s.arrangement = [
    { id: 'r', sceneId: 'a', repeats: 2 },
    { id: 'c', sceneId: 'b', repeats: 1 },
  ];
  const t = newTrack('synth', 'Strings', FACTORY_PRESETS[2]);
  t.clips.a = {
    kind: 'synth',
    phrase: { ...emptyPhrase(), bars, layers: [{ id: 'live', events }] },
  };
  s.tracks = [t];
  return s;
}
const metaText = (m: { bytes: number[] }) => Buffer.from(m.bytes).toString('utf8');
test('arranged MIDI marks the exact song order, preserves spill across repeats and cuts active source state on a new scene', () => {
  const s = song([
    on(3.5, 'a'),
    at(3.55, { type: 'mod', source: 'keys', value: 0.5 }),
    at(3.58, { type: 'pressure', source: 'keys', note: 60, value: 0.7 }),
    at(3.6, { type: 'sustain', source: 'keys', value: 1 }),
    at(3.62, { type: 'bend', source: 'keys', value: -0.5 }),
    at(3.7, { type: 'automation', source: 'surface', target: 'cutoff', value: 0.3 }),
    off(4.75, 'a'),
    at(5, { type: 'sustain', source: 'keys', value: 0 }),
  ]);
  const { tracks, ppq } = readFile(encodeArrangementMidi(s, 143));
  assert.equal(ppq, PPQ);
  assert.deepEqual(
    tracks[0].filter((m) => m.meta === 6).map((m) => [m.tick / PPQ, metaText(m)]),
    [
      [0, 'Rise (1/2)'],
      [4, 'Rise (2/2)'],
      [8, '落下'],
      [12, 'Arrangement end'],
    ],
  );
  const tempo = tracks[0].find((m) => m.meta === 0x51)!;
  assert.equal(Buffer.from(tempo.bytes).readUIntBE(0, 3), Math.round(60000000 / 143));
  const channel = tracks
    .slice(1)
    .flat()
    .filter((m) => m.status !== 255);
  assert.deepEqual(
    channel.filter((m) => m.status >> 4 === 9).map((m) => [m.tick / ppq, m.bytes]),
    [
      [3.5, [60, 80]],
      [7.5, [60, 80]],
    ],
  );
  assert.deepEqual(
    channel.filter((m) => m.status >> 4 === 8).map((m) => m.tick / ppq),
    [4.75, 8],
  );
  assert.deepEqual(
    channel
      .filter((m) => m.status >> 4 === 11 && m.bytes[0] === 64)
      .map((m) => [m.tick / ppq, m.bytes[1]]),
    [
      [3.6, 127],
      [5, 0],
      [7.6, 127],
      [8, 0],
    ],
  );
  assert.ok(channel.some((m) => m.status >> 4 === 14 && m.bytes[1] === 32));
  assert.ok(channel.some((m) => m.status >> 4 === 10 && m.bytes[0] === 60 && m.bytes[1] === 89));
  assert.ok(channel.some((m) => m.status >> 4 === 11 && m.bytes[0] === 1 && m.bytes[1] === 64));
  assert.ok(
    tracks
      .slice(1)
      .every((t) => t.some((m) => m.status >> 4 === 11 && m.bytes[0] === 74 && m.bytes[1] === 38)),
  );
});
test('a longer phrase restarts in a shorter scene; valid short notes and independent expression survive nested unisons', () => {
  const s = song(
    [
      on(0.1, 'k'),
      on(0.3, 'k2'),
      at(0.4, { type: 'pressure', source: 'keys', value: 0.4 }),
      off(0.6, 'k2'),
      off(0.9, 'k'),
      on(3.98, 'edge', 49),
      off(4.25, 'edge', 49),
      on(5, 'hidden', 77),
      off(5.2, 'hidden', 77),
    ],
    2,
  );
  const { tracks } = readFile(encodeArrangementMidi(s, 120));
  assert.equal(tracks.length, 3);
  assert.ok(tracks.slice(1).every((t) => t.some((m) => m.status >> 4 === 13)));
  const all = tracks.flat();
  assert.deepEqual(
    all.filter((m) => m.status >> 4 === 8 && m.bytes[0] === 49).map((m) => m.tick / PPQ),
    [4, 8],
  );
  assert.ok(!all.some((m) => m.status >> 4 === 9 && m.bytes[0] === 77));
});
test('studio mixer, GM drum hits, sample cues and extra MIDI ports are represented honestly', () => {
  const events = Array.from({ length: 16 }, (_, i) => [
    on(0.5, 'n', 55, 'port-' + i),
    off(1, 'n', 55, 'port-' + i),
  ]).flat();
  const s = song(events),
    kit = newTrack('drums', 'Kit', FACTORY_PRESETS[0]),
    sample = newTrack('sample', 'Voice', FACTORY_PRESETS[0]);
  const steps = emptySteps();
  steps[0][0] = true;
  steps[1][4] = true;
  steps[2][6] = true;
  steps[3][12] = true;
  kit.clips.a = { kind: 'drums', steps };
  kit.pan = -0.5;
  s.assets = [{ id: 'intro', name: 'Field Recording.wav', mime: 'audio/wav', data: 'YQ==' }];
  sample.clips.a = { kind: 'sample', assetId: 'intro' };
  s.tracks.push(kit, sample);
  let warning = '';
  let { tracks } = readFile(encodeArrangementMidi(s, 120, (s) => (warning = s)));
  assert.match(warning, /2 MIDI ports/);
  assert.match(warning, /Audio samples/);
  const hits = tracks.flat().filter((m) => m.status === 0x99);
  assert.deepEqual(
    hits.slice(0, 4).map((m) => [m.tick / PPQ, ...m.bytes]),
    [
      [0, 36, 127],
      [1, 38, 127],
      [1.5, 42, 107],
      [3, 39, 127],
    ],
  );
  const kt = tracks.find((t) => t.some((m) => m.status === 0x99))!;
  assert.ok(kt.some((m) => m.status === 0xb9 && m.bytes[0] === 10 && m.bytes[1] === 32));
  const sampleTrack = tracks.find((t) => t.some((m) => m.meta === 7))!;
  assert.ok(sampleTrack.every((m) => m.status === 255));
  assert.deepEqual(
    sampleTrack.filter((m) => m.meta === 7).map((m) => [m.tick / PPQ, metaText(m)]),
    [
      [0, 'Audio only: Field Recording.wav'],
      [4, 'Audio only: Field Recording.wav'],
    ],
  );
  kit.solo = true;
  tracks = readFile(encodeArrangementMidi(s, 120)).tracks;
  assert.equal(tracks.length, 2);
  kit.mute = true;
  assert.throws(() => encodeArrangementMidi(s, 120), /No audible MIDI/);
  kit.solo = false;
  s.tracks[0].mute = true;
  assert.throws(() => encodeArrangementMidi(s, 120), /only audio samples/);
});
test('rejects empty, out-of-range and excessive expanded performance before export', () => {
  assert.throws(() => encodeArrangementMidi(emptyStudio(), 120), /Add a scene/);
  assert.throws(() => encodeArrangementMidi(emptyStudio(), 299.999e5), /tempo/);
  const events = Array.from({ length: 320 }, (_, i) =>
    at(i / 100, { type: 'automation', source: 'xy', target: 'cutoff', value: 0.5 }),
  );
  const s = song(events);
  s.arrangement = Array.from({ length: 50 }, (_, i) => ({
    id: 's' + i,
    sceneId: 'a',
    repeats: 16,
  }));
  assert.throws(() => encodeArrangementMidi(s, 120), /250,000/);
});
