import test from 'node:test';
import assert from 'node:assert/strict';
import { previewMidiSong, buildStudioSong } from '../src/composer/songImport';
import { parseStudio, type StudioState } from '../src/studio/model';
import { encodeArrangementMidi } from '../src/studio/songMidi';
import { readFile } from './read-midi';
import { Track, finishMidi } from '../src/loop/smf';
import { StudioPlayback } from '../src/studio/playback';
import type { SynthEngine } from '../src/audio';
import type { PerformanceEvent } from '../src/model/types';

function fixture() {
  const ppq = 385,
    end = 35 + 31 / ppq,
    t = (b: number) => Math.round(b * ppq);
  const lane = new Track();
  const send = (at: number, ...data: number[]) => lane.event(t(at), data);
  send(30, 144, 57, 72);
  send(30, 144, 60, 98);
  send(30.2, 176, 64, 127);
  send(30.6, 128, 57, 0);
  send(31, 144, 64, 88);
  send(31.5, 224, 0, 77);
  send(32, 128, 64, 0);
  send(32, 176, 64, 0);
  send(32, 144, 64, 96);
  send(32.6, 128, 64, 0);
  send(33.4, 128, 60, 0);
  send(34, 224, 0, 64);
  const src = finishMidi([lane.finish(t(end))], ppq);
  const preview = previewMidiSong(src);
  const { studio } = buildStudioSong(preview, preview.parts, 120);
  studio.conductor = {
    sourcePpq: ppq,
    endBeat: end,
    tempo: [
      { beat: 0, bpm: 120 },
      { beat: 32, bpm: 150 },
    ],
    meter: [
      { beat: 0, numerator: 7, denominator: 8 },
      {
        beat: 8 + 1 / ppq,
        numerator: 5,
        denominator: 4,
        clocksPerClick: 32,
        thirtySecondsPerQuarter: 8,
      },
    ],
  };
  return { studio, ppq, end };
}
function score(s: StudioState) {
  const file = readFile(encodeArrangementMidi(s, 120));
  const voice = file.tracks.find((l) => l.some((x) => x.status >> 4 === 9 && x.bytes[1] > 0))!;
  const musical = voice.filter(
    (x) =>
      x.status >> 4 === 8 ||
      x.status >> 4 === 9 ||
      x.status >> 4 === 14 ||
      (x.status >> 4 === 11 && x.bytes[0] === 64),
  );
  return {
    file,
    voice,
    musical,
    ons: musical.filter((x) => x.status >> 4 === 9 && x.bytes[1] > 0),
    offs: musical.filter((x) => x.status >> 4 === 8 || (x.status >> 4 === 9 && !x.bytes[1])),
  };
}
test('adjacent imported scenes keep exact depressed and pedal-latched notes, boundary reattack, source division, meter, stepped tempos and end tick', () => {
  const { studio, ppq, end } = fixture();
  const { file, musical, ons, offs } = score(parseStudio(JSON.parse(JSON.stringify(studio))));
  assert.equal(file.ppq, ppq);
  assert.deepEqual(
    ons.map((e) => [e.tick, ...e.bytes]),
    [
      [30 * ppq, 57, 72],
      [30 * ppq, 60, 98],
      [31 * ppq, 64, 88],
      [32 * ppq, 64, 96],
    ],
  );
  assert.deepEqual(
    offs.map((e) => [e.tick, e.bytes[0]]),
    [
      [Math.round(30.6 * ppq), 57],
      [32 * ppq, 64],
      [Math.round(32.6 * ppq), 64],
      [Math.round(33.4 * ppq), 60],
    ],
  );
  assert.deepEqual(
    musical.filter((e) => e.tick === 32 * ppq).map((e) => [e.status >> 4, ...e.bytes]),
    [
      [8, 64, 64],
      [11, 64, 0],
      [9, 64, 96],
    ],
  );
  assert.deepEqual(
    musical.filter((e) => e.status >> 4 === 14).map((e) => e.tick),
    [Math.round(31.5 * ppq), 34 * ppq],
  );
  assert.deepEqual(
    file.tracks[0]
      .filter((e) => e.meta === 81)
      .map((e) => [e.tick, Buffer.from(e.bytes).readUIntBE(0, 3)]),
    [
      [0, 500000],
      [32 * ppq, 400000],
    ],
  );
  assert.deepEqual(
    file.tracks[0].filter((e) => e.meta === 88).map((e) => [e.tick, ...e.bytes]),
    [
      [0, 7, 3, 24, 8],
      [8 * ppq + 1, 5, 2, 32, 8],
    ],
  );
  for (const l of file.tracks) assert.equal(l.at(-1)!.tick, Math.round(end * ppq));
});
test('independent, reordered, repeated, or changed scenes keep real editable notes, standalone attacks and matching releases', () => {
  const { studio, ppq } = fixture(),
    [a, b] = studio.arrangement;
  const standalone = { ...studio, conductor: undefined, arrangement: [b] };
  assert.ok(score(standalone).ons.some((e) => e.tick === 0 && e.bytes[0] === 60));
  const reversed = { ...standalone, arrangement: [b, a] };
  assert.ok(score(reversed).ons.some((e) => e.tick === 0 && e.bytes[0] === 60));
  const repeated = { ...standalone, arrangement: [{ ...a, repeats: 2 }, b] };
  assert.deepEqual(
    score(repeated)
      .ons.filter((e) => e.bytes[0] === 60)
      .map((e) => e.tick),
    [30 * 960, 62 * 960],
  );
  const changed = structuredClone(studio),
    k = changed.tracks[0].clips[b.sceneId];
  assert.equal(k.kind, 'synth');
  const opening = k.phrase.layers[0].events.find(
    (x) => x.event.type === 'noteOn' && x.event.note === 60,
  )!;
  assert.equal(opening.event.type, 'noteOn');
  opening.event.velocity = 0.4;
  const restored = parseStudio(changed),
    parsed = restored.tracks[0].clips[b.sceneId];
  assert.equal(parsed.kind, 'synth');
  assert.equal(parsed.continuity, undefined);
  const seen = score(restored);
  assert.ok(seen.ons.some((e) => e.tick === 32 * ppq && e.bytes[0] === 60 && e.bytes[1] === 51));
  assert.equal(seen.ons.length, seen.offs.length);
});
test('Studio scheduling crosses an unedited seam without a stem cut, source change or synthetic note/pedal attack', async () => {
  const { studio } = fixture();
  let now = 0;
  const events: { e: PerformanceEvent; at: number }[] = [],
    cuts: number[] = [];
  const stem = {
    event(e: PerformanceEvent, at: number) {
      events.push({ e, at });
    },
    cut(at: number) {
      cuts.push(at);
    },
    peak() {
      return 0;
    },
    setTempo() {},
    setPatch() {},
    mix() {},
    forget() {},
    dispose() {},
  };
  const engine = {
    get now() {
      return now;
    },
    state: 'running',
    onPanic() {
      return () => {};
    },
    async start() {},
    createMixStem() {
      return stem;
    },
  };
  const player = new StudioPlayback(engine as unknown as SynthEngine);
  player.setSession(studio);
  player.setTempo(120);
  try {
    await player.playArrangement();
    for (let i = 0; i < 950; i++) {
      now += 0.02;
      player['tick']();
    }
    const key = events.filter(
      (x) => (x.e.type === 'noteOn' || x.e.type === 'noteOff') && x.e.note === 60,
    );
    assert.deepEqual(
      key.map((x) => x.e.type),
      ['noteOn', 'noteOff'],
    );
    assert.equal(key[0].e.source, key[1].e.source);
    assert.ok(!cuts.some((at) => Math.abs(at - 16.04) < 0.001));
    assert.equal(player.getSnapshot().mode, 'stopped');
    assert.deepEqual(
      events.filter((x) => x.e.type === 'sustain').map((x) => (x.e as { value: number }).value),
      [1, 0],
    );
  } finally {
    player.dispose();
  }
});
