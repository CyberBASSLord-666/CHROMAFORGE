import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyPhrase } from '../src/loop/phrase';
import { StudioPlayback } from '../src/studio/playback';
import { demoStudio } from '../src/studio/model';
import { appendSceneTake } from '../src/studio/sceneCapture';
import { applyMixTake } from '../src/studio/mixCapture';
import { arrangementEndBeat } from '../src/studio/conductor';
import type { SynthEngine } from '../src/audio';
import type { PerformanceEvent } from '../src/model';

function rig() {
  let now = 0;
  let readAdvance = 0;
  let panic: () => void = () => {};
  class Stem {
    events: { e: PerformanceEvent; at: number }[] = [];
    cuts: number[] = [];
    mixed: number[] = [];
    peak() {
      return 0;
    }
    setTempo() {}
    setPatch() {}
    forget() {}
    dispose() {}
    sample() {}
    mix(level: number) {
      this.mixed.push(level);
    }
    event(e: PerformanceEvent, at: number) {
      this.events.push({ e, at });
    }
    cut(at: number) {
      this.cuts.push(at);
    }
  }
  const stems: Stem[] = [];
  const engine = {
    state: 'running',
    get now() {
      const value = now;
      now += readAdvance;
      return value;
    },
    async start() {},
    onPanic(fn: () => void) {
      panic = fn;
      return () => {};
    },
    createMixStem() {
      const s = new Stem();
      stems.push(s);
      return s;
    },
  };
  const project = demoStudio();
  // Leave two independent synth stems, both available from the first downbeat.
  project.tracks = project.tracks.filter((t) => t.kind === 'synth');
  const [a, b] = project.scenes.map((s) => s.id);
  for (const s of project.scenes) s.bars = 1;
  project.tracks[1].clips[a] = project.tracks[1].clips[b];
  project.arrangement = [
    { id: 'one', sceneId: a, repeats: 2 },
    { id: 'two', sceneId: b, repeats: 1 },
  ];
  const playback = new StudioPlayback(engine as unknown as SynthEngine);
  playback.setSession(project);
  playback.setTempo(240);
  const advance = (to: number) => {
    while (now < to - 1e-8) {
      now = Math.min(to, now + 0.018);
      playback['tick']();
    }
  };
  return { a, b, project, playback, stems, advance, panic: () => panic(),
    advanceClockOnRead: (seconds: number) => { readAdvance = seconds; } };
}

test('a joint Session and mixer take shares one stop beat even when the audio clock advances during cleanup', async () => {
  const { playback, project, a, advance, advanceClockOnRead } = rig();
  try {
    playback.setTempo(120);
    playback.armSceneCapture();
    await playback.launchScene(a);
    advance(0.4);
    playback.startMixCapture({ mode: 'latch' });
    playback.previewCapturedMix({ ...project,
      tracks: project.tracks.map((track, index) => index === 0 ? { ...track, gain: 0.2 } : track),
    });
    advance(0.8);
    const stopBeat = playback.getSnapshot().songBeat;
    // AudioContext.currentTime can advance by a render quantum between two
    // synchronous reads, including while the original mixer state is restored.
    advanceClockOnRead(128 / 48000);
    playback.stop();
    const scene = playback.sceneCapture.getSnapshot().take!;
    const mix = playback.mixCapture.getSnapshot().take!;
    assert.equal(scene.end, stopBeat);
    assert.equal(mix.end, stopBeat);
    assert.equal(mix.lanes[0].points.at(-1)!.beat, stopBeat);
    assert.equal(playback['session'], project);
    assert.equal(playback.getSnapshot().mode, 'stopped');

    const appended = applyMixTake(appendSceneTake(project, scene, 120), mix, arrangementEndBeat(project));
    assert.equal(appended.automation!.find((lane) => lane.target === 'gain')!.points.at(-1)!.beat,
      arrangementEndBeat(appended));
  } finally {
    playback.dispose();
  }
});

test('studio clock schedules independent stems with bar launches, exact repeats and clean end', async () => {
  const { playback, stems, advance, project, a, b } = rig();
  try {
    await playback.playArrangement();
    advance(0.7);
    assert.equal(stems.length, 2);
    assert.equal(playback.getSnapshot().sceneId, a);
    assert.equal(playback.getSnapshot().repetition, 1);
    assert.ok(stems.every((st) => st.events.some((x) => x.e.type === 'noteOn')));
    assert.ok(Math.abs(stems[0].events.find((x) => x.e.type === 'noteOn')!.at - 0.04) < 1e-10);
    advance(1.09);
    assert.equal(playback.getSnapshot().repetition, 2);
    const solo = { ...project, tracks: project.tracks.map((t, i) => ({ ...t, solo: i === 1 })) };
    playback.setSession(solo);
    assert.equal(stems[0].mixed.at(-1), 0);
    assert.ok(stems[1].mixed.at(-1)! > 0);
    advance(2.09);
    assert.equal(playback.getSnapshot().arrangementIndex, 1);
    assert.equal(playback.getSnapshot().sceneId, b);
    advance(3.12);
    assert.equal(playback.getSnapshot().mode, 'stopped');
  } finally {
    playback.dispose();
  }
});

test('a queued clip replaces only its own track at the next bar and global panic cancels transport', async () => {
  const { playback, stems, advance, project, a, b, panic } = rig();
  try {
    await playback.launchScene(a);
    advance(0.8);
    const id = project.tracks[1].id;
    await playback.launchClip(id, b);
    assert.equal(playback.getSnapshot().activeClips[id], a);
    advance(1.09);
    assert.equal(playback.getSnapshot().activeClips[id], b);
    assert.equal(playback.getSnapshot().activeClips[project.tracks[0].id], a);
    assert.ok(stems[1].cuts.some((t) => Math.abs(t - 1.04) < 0.0001));
    panic();
    assert.equal(playback.getSnapshot().mode, 'stopped');
  } finally {
    playback.dispose();
  }
});

test('playing from a later section skips prior repeats and starts on its mapped tempo', async () => {
  const { project, playback, stems, advance, b } = rig();
  project.conductor = {
    tempo: [{ beat: 0, bpm: 120 }, { beat: 8, bpm: 200 }],
    meter: [{ beat: 0, numerator: 4, denominator: 4 }],
  };
  playback.setSession(project);
  try {
    await playback.playArrangement(1);
    advance(.18);
    const snapshot = playback.getSnapshot();
    assert.equal(snapshot.sceneId, b);
    assert.equal(snapshot.arrangementIndex, 1);
    assert.equal(snapshot.repetition, 1);
    assert.equal(snapshot.currentBpm, 200);
    assert.ok(snapshot.songBeat >= 8 && snapshot.songBeat < 9);
    assert.ok(stems.flatMap(s => s.events).some(x => x.e.type === 'noteOn' && Math.abs(x.at - .04) < 1e-6));
    advance(1.4);
    assert.equal(playback.getSnapshot().mode, 'stopped');
    await assert.rejects(playback.playArrangement(2),/scene|section/i);
  } finally {
    playback.dispose();
  }
});

test('a populated final slot plays at the downbeat without allocating 31 empty synth strips', async () => {
  const { playback, advance, stems, project, a } = rig();
  const active = project.tracks[0];
  const empty = { kind: 'synth' as const, phrase: { ...emptyPhrase(), bars: 1, layers: [] } };
  const template = { ...active, clips: { [a]: empty } };
  try {
    project.tracks = Array.from({ length: 32 }, (_, i) => i === 31 ? active : { ...template, id: 'empty-' + i });
    playback.setSession(project);
    await playback.launchScene(a);
    advance(0.33);
    assert.equal(stems.length, 1);
    assert.ok(stems[0].events.some(({ e, at }) => e.type === 'noteOn' && Math.abs(at - .04) < 1e-9));
  } finally {
    playback.dispose();
  }
});

test('slot capture follows the scheduler: a longer independently launched phrase keeps its phase, another track stops on beat eight, and an unheard queued launch is omitted', async () => {
  const { playback, stems, advance, project, a, b } = rig(),
    [lead, answer] = project.tracks;
  const original = lead.clips[a];
  assert.equal(original.kind, 'synth');
  if (original.kind !== 'synth') return;
  lead.clips[a] = {
    kind: 'synth',
    phrase: {
      ...emptyPhrase(),
      bars: 2,
      layers: [
        {
          id: 'long',
          events: [
            {
              beat: 0,
              event: { type: 'noteOn', note: 60, source: 'lead', id: 'held', velocity: 0.72 },
            },
            { beat: 5, event: { type: 'noteOff', note: 60, source: 'lead', id: 'held' } },
            {
              beat: 5.25,
              event: { type: 'noteOn', note: 74, source: 'lead', id: 'answer', velocity: 0.81 },
            },
            { beat: 6, event: { type: 'noteOff', note: 74, source: 'lead', id: 'answer' } },
          ],
        },
      ],
    },
  };
  playback.setSession(project);
  try {
    playback.armSceneCapture();
    await playback.launchClip(lead.id, a);
    advance(0.45);
    await playback.launchClip(answer.id, b);
    advance(1.4);
    playback.stopClip(answer.id);
    assert.equal(playback.getSnapshot().queuedSlot?.kind, 'stop');
    advance(2.2);
    await playback.launchClip(lead.id, b);
    assert.equal(playback.getSnapshot().activeClips[answer.id], undefined);
    advance(2.32);
    playback.stop();
    const take = playback.sceneCapture.getSnapshot().take!;
    assert.deepEqual(
      take.launches.map((p) => [p.beat, p.trackId, p.sceneId, !!p.stop]),
      [
        [0, lead.id, a, false],
        [4, answer.id, b, false],
        [8, answer.id, b, true],
      ],
    );
    assert.ok(take.end > 8 && take.end < 12);
    const upper = stems[0].events.filter((x) => x.e.type === 'noteOn' && x.e.note === 74);
    assert.equal(upper.length, 1);
    assert.ok(Math.abs(upper[0].at - (0.04 + 5.25 * 0.25)) < 1e-7);
    assert.ok(stems[1].cuts.some((time) => Math.abs(time - (0.04 + 8 * 0.25)) < 1e-7));
  } finally {
    playback.dispose();
  }
});
