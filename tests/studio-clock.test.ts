import { spliceTempoMap } from '../src/studio/tempoClock';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ArrangementClock, arrangementSeconds } from '../src/studio/clock';
import { StudioPlayback } from '../src/studio/playback';
import { emptyStudio, newTrack } from '../src/studio/model';
import { emptyPhrase } from '../src/loop/phrase';
import { FACTORY_PRESETS, type PerformanceEvent } from '../src/model';
const close = (a: number, b: number) =>
  assert.ok(Math.abs(a - b) < 1e-8, 'expected ' + a + ' ≈ ' + b);
const tempo = [
  { beat: 0, bpm: 120 },
  { beat: 1.5, bpm: 60 },
  { beat: 3.25, bpm: 240 },
  { beat: 4, bpm: 90 },
];
const at = (b: number) =>
  b < 1.5
    ? b / 2
    : b < 3.25
      ? 0.75 + (b - 1.5)
      : b < 4
        ? 2.5 + (b - 3.25) / 4
        : 2.6875 + ((b - 4) * 2) / 3;
function score() {
  const studio = emptyStudio(),
    scene = studio.scenes[0];
  scene.bars = 1;
  studio.conductor = {
    tempo,
    meter: [
      { beat: 0, numerator: 3, denominator: 4 },
      { beat: 3, numerator: 6, denominator: 8 },
    ],
    endBeat: 6.5,
  };
  const track = newTrack('synth', 'Clock', FACTORY_PRESETS[0]),
    phrase = emptyPhrase();
  phrase.bars = 1;
  phrase.layers = [
    {
      id: 'test',
      events: [0, 1.5, 2.25, 3.25, 3.875].flatMap((beat, i) => [
        {
          beat,
          event: { type: 'noteOn' as const, source: 'test', id: '' + i, note: 64, velocity: 0.7 },
        },
        {
          beat: beat + 0.04,
          event: { type: 'noteOff' as const, source: 'test', id: '' + i, note: 64 },
        },
      ]),
    },
  ];
  track.clips[scene.id] = { kind: 'synth', phrase };
  studio.tracks = [track];
  studio.arrangement = [{ id: 'first', sceneId: scene.id, repeats: 2 }];
  return studio;
}
function rig() {
  let now = 0;
  const starts: number[] = [],
    tempos: { bpm: number; at: number }[] = [];
  const stem = {
    setTempo(bpm: number, at = now) {
      tempos.push({ bpm, at });
    },
    setPatch() {},
    mix() {},
    cut() {},
    forget() {},
    dispose() {},
    peak() {
      return 0;
    },
    event(e: PerformanceEvent, at: number) {
      if (e.type === 'noteOn') starts.push(at);
    },
  };
  const player = new StudioPlayback(
    {
      get now() {
        return now;
      },
      state: 'running',
      start: async () => {},
      onPanic: () => () => {},
      createMixStem: () => stem,
    } as never,
    true,
  );
  return {
    player,
    starts,
    tempos,
    advance(end: number) {
      while (now < end) {
        now = Math.min(end, now + 0.025);
        player['tick']();
      }
    },
  };
}
test('arrangement clock inverts multiple tempo steps and retains committed time across a live tempo edit', () => {
  const clock = new ArrangementClock(tempo);
  for (const beat of [-1, 0, 1.49, 1.5, 2.7, 3.25, 4, 5.5]) {
    close(clock.secondsAt(beat), at(beat));
    close(clock.beatAt(at(beat)), beat);
  }
  clock.constantFrom(3.3, 180, 3.22);
  close(clock.secondsAt(3.22), at(3.22));
  close(clock.secondsAt(3.3), at(3.3));
  close(clock.secondsAt(5.4), at(3.3) + 0.7);
  close(clock.beatAt(at(3.3) + 0.7), 5.4);
});
test('live arrangement, synth tempo changes, fractional source end and song meter share the exact integrated clock', async () => {
  const s = score(),
    { player, starts, tempos, advance } = rig();
  try {
    player.setTempo(210);
    player.setSession(s);
    await player.playArrangement();
    advance(2.54);
    const snapshot = player.getSnapshot();
    close(snapshot.songBeat, 3.41);
    close(snapshot.currentBpm, 240);
    assert.equal(snapshot.songPosition?.denominator, 8);
    assert.equal(snapshot.bar, 2);
    player.setTempo(77);
    advance(at(6.5) + 0.01);
    assert.equal(player.getSnapshot().mode, 'stopped');
    close(arrangementSeconds(s, 210), at(6.5));
    const expected = [0, 1.5, 2.25, 3.25, 3.875, 4, 5.5, 6.25];
    assert.equal(starts.length, expected.length);
    expected.forEach((beat, i) => close(starts[i], at(beat)));
    for (const mark of tempo)
      assert.ok(tempos.some((t) => t.bpm === mark.bpm && Math.abs(t.at - at(mark.beat)) < 1e-8));
    assert.ok(!tempos.some((t) => t.bpm === 77));
  } finally {
    player.dispose();
  }
});
test('a standalone scene in a conductor project still uses the toolbar clock', async () => {
  const s = score(),
    { player, starts, tempos, advance } = rig();
  try {
    player.setSession(s);
    player.setTempo(150);
    await player.launchScene(s.scenes[0].id);
    advance(1.26);
    const expected = [0, 1.5 * 0.4, 2.25 * 0.4, 3.25 * 0.4];
    assert.equal(starts.length, expected.length);
    expected.forEach((t, i) => close(starts[i], t));
    assert.ok(!tempos.some((t) => t.bpm === 60));
    assert.equal(player.getSnapshot().songPosition, null);
  } finally {
    player.dispose();
  }
});

test('copying a tempo ramp retains a distinct marker within a nanobeat of the origin', () => {
  const points = [
    { beat: 0, bpm: 120, rampTo: 110 },
    { beat: 5e-10, bpm: 120 },
    { beat: 2, bpm: 110 },
  ];
  const joined = spliceTempoMap([
    { points, from: 0, to: 0.75, at: 0 },
    { points, from: 1.25, to: Infinity, at: 0.75 },
  ]);
  assert.equal(joined[0].beat, 0);
  assert.equal(joined[1].beat, 5e-10);
  assert.equal(joined[0].rampTo, 110);
});
