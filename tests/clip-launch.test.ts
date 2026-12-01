import test from 'node:test';
import assert from 'node:assert/strict';
import { StudioPlayback } from '../src/studio/playback';
import { emptyStudio, newTrack, parseStudio, removeScene, removeUnusedAssets, type StudioClip } from '../src/studio/model';
import { FACTORY_PRESETS } from '../src/model/presets';
import { emptyPhrase } from '../src/loop/phrase';
import type { PerformanceEvent } from '../src/model/types';
import type { SynthEngine } from '../src/audio';
import { defaultClipFollow, defaultClipLaunch, followDestination, nextLaunchBeat, parseClipLaunch } from '../src/studio/clipLaunch';
import { appendSceneTake } from '../src/studio/sceneCapture';
import { encodeArrangementMidi } from '../src/studio/songMidi';
import { readMidi } from '../src/composer/midiImport';
import { InstrumentDSP } from '../src/audio/instrument.js';

function phrase(note: number): StudioClip {
  return { kind: 'synth', phrase: { ...emptyPhrase(), bars: 2, layers: [{ id: 'part', events: [
    { beat: 0, event: { type: 'noteOn', note, velocity: 0.8, source: 'part', id: 'held' } },
    { beat: 6, event: { type: 'noteOff', note, source: 'part', id: 'held' } },
    { beat: 5, event: { type: 'noteOn', note: note + 12, velocity: 0.7, source: 'part', id: 'upper' } },
    { beat: 6, event: { type: 'noteOff', note: note + 12, source: 'part', id: 'upper' } },
  ].sort((a, b) => a.beat - b.beat) }] } };
}
function rig(pcm = false) {
  let now = 0, blocked: Promise<void> | undefined;
  class Stem {
    events: { e: PerformanceEvent; at: number; group?: string }[] = [];
    cuts: { at: number; group?: string }[] = [];
    group?: string;
    dsp = pcm ? new InstrumentDSP(48000) : undefined;
    frame = 0;
    pcm: number[] = [];
    peak() { return 0; } setTempo() {} forget() {} dispose() {} mix() {}
    setPatch(patch: object, at = now) { this.send({ type: 'patch', values: patch, instant: true }, at); }
    send(e: object, at: number) { this.dsp?.enqueue({ ...e, ...(this.group ? { scheduleGroup: this.group } : {}) }, Math.round(at * 48000)); }
    event(e: PerformanceEvent, at: number) { this.events.push({ e, at, group: this.group }); this.send(e, at); }
    cut(at: number) { this.cuts.push({ at, group: this.group }); this.events = this.events.filter(e => e.at < at); this.send({ type: 'cutTrack' }, at); }
    withScheduleGroup<T>(group: string | undefined, fn: () => T) {
      const previous = this.group; this.group = group;
      try { return fn(); } finally { this.group = previous; }
    }
    cancelScheduleGroup(group: string, from: number) {
      this.events = this.events.filter(e => e.group !== group || e.at < from - 1e-7);
      this.cuts = this.cuts.filter(e => e.group !== group || e.at < from - 1e-7);
      this.dsp?.enqueue({ type: 'cancelScheduleGroup', group }, Math.round(from * 48000));
    }
    renderTo(time: number) {
      if (!this.dsp) return;
      const end = Math.round(time * 48000), left = new Float32Array(end - this.frame), right = new Float32Array(left.length);
      this.dsp.render(left, right, this.frame); this.frame = end;
      this.pcm.push(...left);
    }
  }
  const stems: Stem[] = [];
  const engine = {
    state: 'running', get now() { return now; },
    async start() { if (blocked) await blocked; },
    onPanic() { return () => {}; },
    createMixStem() { const stem = new Stem(); stems.push(stem); return stem; },
  };
  const project = emptyStudio();
  project.scenes = [
    { id: 'a', name: 'A', bars: 2 }, { id: 'b', name: 'B', bars: 2 },
    { id: 'gap', name: 'Gap', bars: 1 }, { id: 'c', name: 'C', bars: 2 },
  ];
  project.tracks = ['lead', 'answer'].map((id, i) => ({
    ...newTrack('synth', id, FACTORY_PRESETS[0]), id,
    clips: { a: phrase(48 + i * 12), b: phrase(50 + i * 12), c: phrase(52 + i * 12) },
  }));
  const playback = new StudioPlayback(engine as unknown as SynthEngine);
  playback.setSession(project); playback.setTempo(240);
  const advance = (beat: number) => {
    const to = .04 + beat * .25;
    while (now < to - 1e-8) { now = Math.min(to, now + .018); for (const stem of stems) stem.renderTo(now); playback['tick'](); }
  };
  return { project, playback, stems, advance,
    block() { let release!: () => void; blocked = new Promise(resolve => { release = resolve; });
      return () => { blocked = undefined; release(); }; },
  };
}

test('clip launch metadata survives project parsing and rejects invalid timing, modes and random seeds', () => {
  const r = rig();
  try {
    r.project.tracks[0].clips.a.launch = { mode: 'gate', quantize: .25, legato: true,
      follow: { ...defaultClipFollow, probability: .42, afterBeats: 3.5, seed: 4294967295 } };
    assert.deepEqual(parseStudio(JSON.parse(JSON.stringify(r.project))), r.project);
    for (const bad of [ { mode: 'unknown' }, { quantize: .3 }, { legato: 1 },
      { follow: { ...defaultClipFollow, afterBeats: 0 } },
      { follow: { ...defaultClipFollow, seed: 1.1 } },
      { follow: { ...defaultClipFollow, probability: 1.01 } },
    ]) assert.throws(() => parseClipLaunch(bad));
    assert.deepEqual(parseClipLaunch({}), defaultClipLaunch);
    assert.equal(nextLaunchBeat(.6, .25), .75);
    assert.equal(nextLaunchBeat(4, 4), 8);
    assert.equal(nextLaunchBeat(.6, 0, .62), .62);
  } finally { r.playback.dispose(); }
});

test('held repeat uses its grid, overrides legato for retriggers, and release continues the current pass', async () => {
  const { project, playback, advance, stems } = rig();
  project.tracks = [project.tracks[0]];
  project.tracks[0].clips.a.launch = { mode: 'repeat', quantize: 1, legato: true };
  try {
    playback.armSceneCapture(); await playback.launchClip('lead', 'a'); advance(2.2);
    playback.releaseClip('lead', 'a'); advance(4.2);
    assert.equal(playback.getSnapshot().activeClips.lead, 'a');
    const attacks = stems[0].events.filter(x => x.e.type === 'noteOn').map(x => Math.round((x.at - .04) * 4 * 1e6) / 1e6);
    assert.deepEqual(attacks, [0, 1, 2]);
    playback.stop();
    const take = playback.sceneCapture.getSnapshot().take!;
    assert.deepEqual(take.launches.map(mark => [mark.beat, mark.offsetBeats ?? 0]), [[0, 0], [1, 0], [2, 0]]);
    const midi = readMidi(encodeArrangementMidi(appendSceneTake(project, take, 240), 240));
    assert.deepEqual(midi.parts.flatMap(p => p.messages).filter(m => m.kind === 9 && m.b).map(m => m.beat), [0, 1, 2]);
  } finally { playback.dispose(); }
});

test('release inside repeat look-ahead restores the exact sounding DSP voice and capture without stealing another queued track', async () => {
  async function perform(repeat: boolean) {
    const { project, playback, advance, stems } = rig(true);
    project.tracks[0].clips.a.launch = { ...defaultClipLaunch, mode: repeat ? 'repeat' : 'trigger', quantize: 1 };
    project.tracks[1].clips.b.launch = { ...defaultClipLaunch, quantize: 1 };
    try {
      playback.armSceneCapture(); await playback.launchClip('lead', 'a'); advance(.4);
      await playback.launchClip('answer', 'b'); advance(.8);
      if (repeat) {
        assert.ok(stems[0].events.some(e => e.group && e.at > .24), 'next repeat is already scheduled');
        playback.releaseClip('lead', 'a');
      }
      advance(2.2); playback.stop();
      return { pcm: stems[0].pcm, events: stems[0].events, take: playback.sceneCapture.getSnapshot().take!, project };
    } finally { playback.dispose(); }
  }
  const reference = await perform(false), actual = await perform(true);
  assert.ok(actual.pcm.some(n => Math.abs(n) > .001));
  assert.deepEqual(actual.pcm, reference.pcm, 'canceling a future cut/retrigger preserves oscillator and envelope phase sample for sample');
  assert.deepEqual(actual.take.launches.map(p => [p.beat, p.trackId, p.sceneId]), [[0, 'lead', 'a'], [1, 'answer', 'b']]);
  const midi = readMidi(encodeArrangementMidi(appendSceneTake(actual.project, actual.take, 240), 240));
  assert.deepEqual(midi.parts.flatMap(p => p.messages).filter(m => m.kind === 9 && m.b).map(m => [m.beat, m.a]), [[0, 48], [1, 62]]);
});

test('repeat with immediate launch uses one beat, and release cancels an unheard first launch', async () => {
  const { project, playback, advance, stems } = rig();
  project.tracks[0].clips.a.launch = { ...defaultClipLaunch, mode: 'repeat', quantize: 0 };
  try {
    await playback.launchClip('lead', 'a'); playback.releaseClip('lead', 'a'); advance(.2);
    assert.equal(playback.getSnapshot().activeClips.lead, undefined);
    assert.equal(stems[0].events.filter(e => e.e.type === 'noteOn').length, 0);
    playback.stop();
    playback.armSceneCapture(); await playback.launchClip('lead', 'a'); advance(3.6); playback.releaseClip('lead', 'a');
    playback.stop();
    assert.deepEqual(playback.sceneCapture.getSnapshot().take!.launches.map(mark => mark.beat), [0, 1, 2, 3]);
  } finally { playback.dispose(); }
});

test('Jump crosses clip groups by stable scene ID and destination deletion retires only its affected choice', async () => {
  const { project, playback, advance } = rig();
  const follow = { ...defaultClipFollow, action: 'jump' as const, targetSceneId: 'c', alternative: 'stop' as const, afterBeats: 1 };
  project.tracks[0].clips.a.launch = { ...defaultClipLaunch, follow };
  project.scenes[0].follow = { ...follow, targetSceneId: 'b' };
  assert.deepEqual(parseStudio(JSON.parse(JSON.stringify(project))), project);
  const invalid = structuredClone(project);
  invalid.tracks[0].clips.a.launch!.follow!.targetSceneId = 'gap';
  assert.throws(() => parseStudio(invalid), /destination/);
  assert.throws(() => parseClipLaunch({ follow: { ...follow, targetSceneId: undefined } }), /destination/);
  const removed = removeScene(project, 'c');
  assert.equal(removed.tracks[0].clips.a.launch!.follow!.action, 'none');
  assert.equal(removed.tracks[0].clips.a.launch!.follow!.alternative, 'stop');
  const noClip = structuredClone(project); delete noClip.tracks[0].clips.c;
  assert.equal(removeUnusedAssets(noClip).tracks[0].clips.a.launch!.follow!.action, 'none');
  try {
    // A clip-only launch does not start its scene's follow timer.
    playback.armSceneCapture(); await playback.launchClip('lead', 'a'); advance(1.2); playback.stop();
    assert.deepEqual(playback.sceneCapture.getSnapshot().take!.launches.map(mark => [mark.beat, mark.sceneId]), [[0, 'a'], [1, 'c']]);
    assert.equal(followDestination({ ...follow, probability: 0, alternative: 'jump', alternativeTargetSceneId: 'b' }, ['a'], 'a', 'lead', 0, ['a', 'b', 'c']), 'b');
  } finally { playback.dispose(); }
});

test('scene follow overrides coincident clip actions, shares one stop beat and reopens the captured MIDI arrangement', async () => {
  const { project, playback, advance } = rig();
  project.scenes[0].follow = { ...defaultClipFollow, action: 'jump', targetSceneId: 'c', afterBeats: 2 };
  project.scenes[3].follow = { ...defaultClipFollow, action: 'stop', afterBeats: 1 };
  for (const track of project.tracks) track.clips.a.launch = { ...defaultClipLaunch, follow: { ...defaultClipFollow, action: 'stop', afterBeats: 2 } };
  try {
    playback.armSceneCapture(); await playback.launchScene('a'); advance(2.1);
    assert.deepEqual(playback.getSnapshot().activeClips, { lead: 'c', answer: 'c' });
    advance(3.2); assert.deepEqual(playback.getSnapshot().activeClips, {});
    playback.stop();
    const take = playback.sceneCapture.getSnapshot().take!;
    assert.deepEqual(take.launches.map(mark => [mark.beat, mark.sceneId, mark.trackId, !!mark.stop]),
      [[0, 'a', undefined, false], [2, 'c', undefined, false], [3, 'c', 'lead', true], [3, 'c', 'answer', true]]);
    const song = appendSceneTake(project, take, 240);
    assert.deepEqual(parseStudio(JSON.parse(JSON.stringify(song))), song);
    const midi = readMidi(encodeArrangementMidi(song, 240));
    assert.deepEqual(midi.parts.flatMap(part => part.messages).filter(m => m.kind === 9 && m.b).map(m => [m.beat, m.a]), [[0, 48], [2, 52], [0, 60], [2, 64]]);
  } finally { playback.dispose(); }
});

test('scene follow timer survives natural loop wraps and empty destination scenes provide an intentional rest', async () => {
  const { project, playback, advance } = rig();
  project.scenes[0].follow = { ...defaultClipFollow, action: 'jump', targetSceneId: 'gap', afterBeats: 9 };
  project.scenes[2].follow = { ...defaultClipFollow, action: 'jump', targetSceneId: 'b', afterBeats: 1 };
  try {
    playback.armSceneCapture(); await playback.launchScene('a'); advance(8.5);
    assert.equal(playback.getSnapshot().activeClips.lead, 'a');
    advance(9.2); assert.deepEqual(playback.getSnapshot().activeClips, {});
    advance(10.2); assert.equal(playback.getSnapshot().activeClips.lead, 'b');
    playback.stop();
    assert.deepEqual(playback.sceneCapture.getSnapshot().take!.launches.map(mark => [mark.beat, mark.sceneId]), [[0, 'a'], [9, 'gap'], [10, 'b']]);
  } finally { playback.dispose(); }
});

test('releasing Repeat preserves a queued manual stop and a same-beat whole-scene replacement', async () => {
  for (const sceneChange of [false, true]) {
    const { project, playback, advance } = rig();
    project.tracks[0].clips.a.launch = { ...defaultClipLaunch, mode: 'repeat', quantize: .25 };
    try {
      playback.armSceneCapture(); await playback.launchClip('lead', 'a'); advance(.4);
      if (sceneChange) await playback.launchScene('b'); else playback.stopClip('lead');
      advance(3.8); playback.releaseClip('lead', 'a'); advance(4.2);
      assert.equal(playback.getSnapshot().activeClips.lead, sceneChange ? 'b' : undefined);
      playback.stop();
      const atFour = playback.sceneCapture.getSnapshot().take!.launches.filter(mark => Math.abs(mark.beat - 4) < 1e-7);
      assert.equal(atFour.length, 1);
      assert.equal(atFour[0].sceneId, sceneChange ? 'b' : 'a');
      assert.equal(!!atFour[0].stop, !sceneChange);
    } finally { playback.dispose(); }
  }
});

test('weighted scene follow chains reproduce the same actual sequence after transport restart', async () => {
  async function run() {
    const { project, playback, advance } = rig();
    project.scenes = project.scenes.filter(scene => scene.id !== 'gap');
    for (const scene of project.scenes) scene.follow = { ...defaultClipFollow, action: 'random', alternative: 'other', probability: .37, seed: 719, afterBeats: 1 };
    try {
      playback.armSceneCapture(); await playback.launchScene('a'); advance(6.2); playback.stop();
      return playback.sceneCapture.getSnapshot().take!.launches;
    } finally { playback.dispose(); }
  }
  const first = await run();
  assert.equal(first.length, 7);
  assert.deepEqual(first, await run());
});

test('different clip grids keep separate queue boundaries and capture exactly the executed beats', async () => {
  const { project, playback, advance, stems } = rig();
  project.tracks[0].clips.b.launch = { ...defaultClipLaunch, quantize: 1 };
  project.tracks[1].clips.b.launch = { ...defaultClipLaunch, quantize: 4 };
  try {
    playback.armSceneCapture(); await playback.launchScene('a'); advance(.5);
    await playback.launchClip('lead', 'b'); await playback.launchClip('answer', 'b');
    advance(1.1);
    assert.deepEqual(playback.getSnapshot().activeClips, { lead: 'b', answer: 'a' });
    advance(4.1);
    assert.deepEqual(playback.getSnapshot().activeClips, { lead: 'b', answer: 'b' });
    assert.ok(stems[0].events.some(x => x.e.type === 'noteOn' && x.e.note === 50 && Math.abs(x.at - .29) < 1e-8));
    assert.ok(stems[1].events.some(x => x.e.type === 'noteOn' && x.e.note === 62 && Math.abs(x.at - 1.04) < 1e-8));
    playback.stop();
    assert.deepEqual(playback.sceneCapture.getSnapshot().take!.launches.map(x => [x.beat, x.trackId, x.sceneId]),
      [[0, undefined, 'a'], [1, 'lead', 'b'], [4, 'answer', 'b']]);
  } finally { playback.dispose(); }
});

test('toggle cancels an unheard queued launch and stops an audible clip on its selected grid', async () => {
  const { project, playback, advance } = rig();
  project.tracks[0].clips.b.launch = { ...defaultClipLaunch, mode: 'toggle', quantize: 2 };
  try {
    await playback.launchClip('lead', 'a'); advance(.5);
    await playback.launchClip('lead', 'b'); await playback.launchClip('lead', 'b');
    advance(2.1); assert.equal(playback.getSnapshot().activeClips.lead, 'a');
    await playback.launchClip('lead', 'b'); advance(4.1);
    assert.equal(playback.getSnapshot().activeClips.lead, 'b');
    await playback.launchClip('lead', 'b'); advance(6.1);
    assert.equal(playback.getSnapshot().activeClips.lead, undefined);
  } finally { playback.dispose(); }
});

test('gate release cancels preparation and queued starts, and releases a heard gate on its grid', async () => {
  const { project, playback, advance, block } = rig();
  project.tracks[0].clips.b.launch = { ...defaultClipLaunch, mode: 'gate', quantize: 4 };
  try {
    const unblock = block();
    const pending = playback.launchClip('lead', 'b');
    playback.releaseClip('lead', 'b'); unblock();
    assert.equal(await pending, false);
    assert.equal(playback.getSnapshot().mode, 'stopped');
    await playback.launchClip('lead', 'a'); advance(.5);
    await playback.launchClip('lead', 'b'); playback.releaseClip('lead', 'b');
    advance(4.1); assert.equal(playback.getSnapshot().activeClips.lead, 'a');
    await playback.launchClip('lead', 'b'); advance(8.1);
    assert.equal(playback.getSnapshot().activeClips.lead, 'b');
    playback.releaseClip('lead', 'b'); advance(12.1);
    assert.equal(playback.getSnapshot().activeClips.lead, undefined);
  } finally { playback.dispose(); }
});

test('gate release inside look-ahead removes already scheduled attacks before they sound', async () => {
  const { project, playback, advance, stems } = rig();
  project.tracks[0].clips.b.launch = { ...defaultClipLaunch, mode: 'gate', quantize: 4 };
  try {
    await playback.launchClip('lead', 'a'); advance(.5);
    await playback.launchClip('lead', 'b'); advance(3.8);
    // The output still shows A, while the scheduler has planned B at beat four.
    assert.equal(playback.getSnapshot().activeClips.lead, 'a');
    playback.releaseClip('lead', 'b'); advance(4.1);
    assert.equal(playback.getSnapshot().activeClips.lead, undefined);
    assert.ok(!stems[0].events.some(x => x.e.type === 'noteOn' && x.e.note === 50));
  } finally { playback.dispose(); }
});

test('legato chases held notes and preserves source phase through captured arrangement and MIDI export', async () => {
  const { project, playback, advance, stems } = rig();
  project.tracks = [project.tracks[0]];
  project.tracks[0].clips.b.launch = { ...defaultClipLaunch, quantize: 1, legato: true };
  try {
    playback.armSceneCapture(); await playback.launchClip('lead', 'a'); advance(2.2);
    await playback.launchClip('lead', 'b'); advance(6.2); playback.stop();
    assert.ok(stems[0].events.some(x => x.e.type === 'noteOn' && x.e.note === 50 && Math.abs(x.at - .79) < 1e-8));
    assert.ok(stems[0].events.some(x => x.e.type === 'noteOn' && x.e.note === 62 && Math.abs(x.at - 1.29) < 1e-8));
    const take = playback.sceneCapture.getSnapshot().take!;
    assert.equal(take.launches[1].offsetBeats, 3);
    const song = appendSceneTake(project, take, 240);
    assert.equal(song.tracks[0].regions![1].offsetBeats, 3);
    assert.deepEqual(parseStudio(JSON.parse(JSON.stringify(song))), song);
    const midi = readMidi(encodeArrangementMidi(song, 240));
    const onsets = midi.parts.flatMap(p => p.messages).filter(m => m.kind === 9 && m.b > 0).map(m => [m.beat, m.a]);
    assert.deepEqual(onsets, [[0, 48], [3, 50], [5, 62]]);
  } finally { playback.dispose(); }
});

test('follow actions use their own exact beat intervals and capture automatic launches and stops', async () => {
  const { project, playback, advance } = rig();
  project.tracks = [project.tracks[0]];
  project.tracks[0].clips.a.launch = { ...defaultClipLaunch, follow: { ...defaultClipFollow, afterBeats: 2 } };
  project.tracks[0].clips.b.launch = { ...defaultClipLaunch, follow: { ...defaultClipFollow, action: 'stop', afterBeats: 1 } };
  try {
    playback.armSceneCapture(); await playback.launchClip('lead', 'a'); advance(2.1);
    assert.equal(playback.getSnapshot().activeClips.lead, 'b');
    advance(3.2); assert.equal(playback.getSnapshot().activeClips.lead, undefined);
    playback.stop();
    assert.deepEqual(playback.sceneCapture.getSnapshot().take!.launches.map(x => [x.beat, x.sceneId, !!x.stop]),
      [[0, 'a', false], [2, 'b', false], [3, 'b', true]]);
  } finally { playback.dispose(); }
});

test('an immediate legato press supersedes a look-ahead follow without stealing another track’s future launch', async () => {
  const { project, playback, advance, stems } = rig();
  project.tracks[0].clips.a.launch = { ...defaultClipLaunch, follow: { ...defaultClipFollow, afterBeats: 1 } };
  project.tracks[0].clips.c.launch = { ...defaultClipLaunch, quantize: 0, legato: true };
  project.tracks[1].clips.b.launch = { ...defaultClipLaunch, quantize: 1 };
  try {
    playback.armSceneCapture(); await playback.launchScene('a'); advance(.4);
    await playback.launchClip('answer', 'b'); advance(.8);
    // Both track replacements at beat one are already scheduled in look-ahead.
    await playback.launchClip('lead', 'c'); advance(.9);
    assert.deepEqual(playback.getSnapshot().activeClips, { lead: 'c', answer: 'a' });
    advance(1.2); assert.deepEqual(playback.getSnapshot().activeClips, { lead: 'c', answer: 'b' });
    assert.ok(!stems[0].events.some(e => e.e.type === 'noteOn' && e.e.note === 50));
    playback.stop();
    const take = playback.sceneCapture.getSnapshot().take!;
    assert.deepEqual(take.launches.map(p => [p.trackId, p.sceneId]), [[undefined, 'a'], ['lead', 'c'], ['answer', 'b']]);
    assert.ok(Math.abs(take.launches[1].beat - .82) < 1e-8);
    assert.ok(Math.abs(take.launches[1].offsetBeats! - .82) < 1e-8);
    assert.equal(take.launches[2].beat, 1);
    assert.doesNotThrow(() => parseStudio(appendSceneTake(project, take, 240)));
  } finally { playback.dispose(); }
});

test('empty slots bound follow groups, and Keep playing ends follow activity until another launch', async () => {
  const { project, playback, advance } = rig();
  project.tracks = [project.tracks[0]];
  delete project.tracks[0].clips.b;
  project.tracks[0].clips.a.launch = { ...defaultClipLaunch, follow: { ...defaultClipFollow, afterBeats: 1 } };
  try {
    playback.armSceneCapture(); await playback.launchClip('lead', 'a'); advance(2.2);
    assert.equal(playback.getSnapshot().activeClips.lead, 'a'); playback.stop();
    assert.deepEqual(playback.sceneCapture.getSnapshot().take!.launches.map(x => x.sceneId), ['a', 'a', 'a']);
    playback.sceneCapture.discard();
    project.tracks[0].clips.a.launch.follow!.action = 'none';
    playback.armSceneCapture(); await playback.launchClip('lead', 'a'); advance(7);
    playback.stop();
    assert.equal(playback.sceneCapture.getSnapshot().take!.launches.length, 1);
  } finally { playback.dispose(); }
});

test('follow probability endpoints and seeded random choice are deterministic without changing arrangement playback', async () => {
  const scenes = ['a', 'b', 'c'];
  const settings = { ...defaultClipFollow, action: 'other' as const, alternative: 'stop' as const, probability: .5, seed: 178 };
  const choices = () => Array.from({ length: 24 }, (_, i) => followDestination(settings, scenes, 'a', 'lead', i));
  assert.deepEqual(choices(), choices());
  assert.ok(choices().includes(null)); assert.ok(choices().some(c => c === 'b' || c === 'c'));
  assert.ok(!choices().includes('a'));
  assert.equal(followDestination({ ...settings, probability: 0 }, scenes, 'a', 'lead', 0), null);
  assert.notEqual(followDestination({ ...settings, probability: 1 }, scenes, 'a', 'lead', 0), null);
  const { project, playback, advance } = rig();
  project.tracks[0].clips.a.launch = { ...defaultClipLaunch, follow: { ...defaultClipFollow, action: 'stop', afterBeats: 1 } };
  project.arrangement = [{ id: 'section', sceneId: 'a', repeats: 1, beats: 4 }];
  try { await playback.playArrangement(); advance(2); assert.equal(playback.getSnapshot().mode, 'arrangement');
    assert.equal(playback.getSnapshot().activeClips.lead, 'a'); advance(4.2); assert.equal(playback.getSnapshot().mode, 'stopped');
  } finally { playback.dispose(); }
});
