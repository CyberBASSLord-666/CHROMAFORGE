import test from 'node:test';
import assert from 'node:assert/strict';
import { FACTORY_PRESETS, makeProject, parseProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack, parseStudio, type TimedDrumClip } from '../src/studio/model';
import { StudioPlayback } from '../src/studio/playback';
import { gmDrumName } from '../src/studio/percussion';
import { encodeArrangementMidi } from '../src/studio/songMidi';
import { readFile } from './read-midi';
import { installLatencyCalibration } from './audio-latency-fixture';
const original: TimedDrumClip = {
  kind: 'drums',
  beats: 8,
  hits: [
    { beat: 125 / 960, note: 46, velocity: 29, duration: 172 / 960 },
    { beat: 997 / 960, note: 44, velocity: 103, duration: 67 / 960 },
    { beat: 6.3125, note: 124, velocity: 58 },
  ],
};
function song(clip: TimedDrumClip = original) {
  const s = emptyStudio(),
    scene = s.scenes[0],
    track = newTrack('drums', 'Imported kit', FACTORY_PRESETS[0]);
  scene.bars = 2;
  track.clips[scene.id] = clip;
  s.tracks = [track];
  s.arrangement = [{ id: 'part', repeats: 2, sceneId: scene.id }];
  return s;
}
test('timed drum hits and original MIDI gate lengths survive project JSON and two arrangement cycles', () => {
  const s = song();
  const restored = parseProject(
    JSON.parse(
      JSON.stringify(
        makeProject('Kit', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings(), undefined, s),
      ),
    ),
  );
  assert.deepEqual(restored.studio.tracks[0].clips[s.scenes[0].id], original);
  const { tracks, ppq } = readFile(encodeArrangementMidi(restored.studio, 120));
  const hits = tracks.flat().filter((m) => m.status === 0x99);
  assert.deepEqual(
    hits.map((m) => [m.tick, ...m.bytes]),
    [0, 8].flatMap((offset) =>
      original.hits.map((h) => [Math.round((h.beat + offset) * ppq), h.note, h.velocity]),
    ),
  );
  const inputGates = tracks.flat().filter((m) => m.status === 0x89 && m.bytes[0] !== 124);
  assert.deepEqual(
    inputGates.map((m) => m.tick),
    [297, 1064, 7977, 8744],
  );
  assert.equal(gmDrumName(46), 'Open hi-hat');
  assert.equal(gmDrumName(124), 'Auxiliary percussion');
});
test('invalid timing, mixed clip representations, velocities and oversized percussion are rejected before use', () => {
  for (const edit of [
    { ...original, steps: [] },
    { ...original, hits: [{ beat: 8, note: 1, velocity: 9 }] },
    { ...original, hits: [{ beat: 0, note: 24, velocity: 0 }] },
    { ...original, hits: [{ beat: 0, note: 128, velocity: 99 }] },
    { ...original, hits: [{ beat: 0, note: 36, velocity: 20, duration: 0 }] },
    { ...original, hits: Array(16385).fill(original.hits[0]) },
  ])
    assert.throws(() => parseStudio(song(edit as TimedDrumClip)));
});
function playback(events: { at: number; level: number; note: number }[]) {
  let now = 0;
  const ctx = {
    sampleRate: 8000,
    createBuffer: (_channels: number, size: number, rate: number) => {
      const data = new Float32Array(size);
      return { duration: size / rate, getChannelData: () => data };
    },
  };
  const stem = {
    setTempo() {},
    mix() {},
    cut() {},
    dispose() {},
    peak: () => 0,
    percussion(_b: unknown, at: number, level: number, note: number) {
      events.push({ at, level, note });
    },
  };
  const engine = {
    get now() {
      return now;
    },
    state: 'running',
    start: async () => {},
    mixContext: ctx,
    onPanic: () => () => {},
    createMixStem: () => stem,
  };
  const player = new StudioPlayback(engine as never, true);
  return {
    player,
    advance(s: number) {
      for (let t = now; t <= s; t += 0.02) {
        now = t;
        player['tick']();
      }
    },
  };
}
test('the audio-clock scheduler uses exact off-grid onsets, velocities and the imported two-bar period', async t => {
  installLatencyCalibration(t);
  const events: { at: number; level: number; note: number }[] = [];
  const { player, advance } = playback(events);
  try {
    player.setTempo(120);
    player.setSession(song());
    await player.playArrangement();
    advance(8.1);
    assert.deepEqual(
      events,
      [0, 4].flatMap((t) =>
        original.hits.map((h) => ({ at: t + h.beat * 0.5, note: h.note, level: h.velocity / 127 })),
      ),
    );
  } finally {
    player.dispose();
  }
});
test('dense percussion across the pattern wrap is refused without scheduling a partial render', async t => {
  installLatencyCalibration(t);
  const events: { at: number; level: number; note: number }[] = [];
  const { player } = playback(events);
  try {
    player.setSession(
      song({
        kind: 'drums',
        beats: 8,
        hits: Array.from({ length: 66 }, (_, i) => ({
          beat: i < 33 ? 0 : 7.99,
          note: 51,
          velocity: 124,
        })),
      }),
    );
    await assert.rejects(player.playArrangement(), /64 percussion hits/);
    assert.equal(events.length, 0);
  } finally {
    player.dispose();
  }
});
