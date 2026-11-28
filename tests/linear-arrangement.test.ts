import test from 'node:test';
import assert from 'node:assert/strict';
import { StudioPlayback } from '../src/studio/playback';
import type { SynthEngine } from '../src/audio';
import { FACTORY_PRESETS } from '../src/model/presets';
import type { PerformanceEvent } from '../src/model/types';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack, parseStudio, removeUnusedAssets } from '../src/studio/model';
import { arrangementEndBeat } from '../src/studio/conductor';
import { regionsForTrack, setTrackRegions, parseLinearRegions } from '../src/studio/linearRegions';
import { encodeArrangementMidi } from '../src/studio/songMidi';
import { readFile } from './read-midi';

const key = { note: 64, source: 'port:1', id: 'finger' };
function fixture() {
  const studio = emptyStudio(),
    track = newTrack('synth', 'Pedal test', FACTORY_PRESETS[0]),
    source = studio.scenes[0].id;
  studio.scenes[0].bars = 1;
  track.clips[source] = {
    kind: 'synth',
    phrase: {
      ...emptyPhrase(),
      bars: 1,
      layers: [
        {
          id: 'take',
          events: [
            { beat: 0, event: { type: 'noteOn', ...key, velocity: 0.8 } },
            { beat: 0.25, event: { type: 'bend', source: key.source, value: 0.2 } },
            { beat: 0.5, event: { type: 'sustain', source: key.source, value: 1 } },
            { beat: 0.75, event: { type: 'noteOff', ...key } },
            { beat: 1.25, event: { type: 'sustain', source: key.source, value: 0 } },
            { beat: 2, event: { type: 'noteOn', ...key, velocity: 0.6 } },
            { beat: 3, event: { type: 'noteOff', ...key } },
          ],
        },
      ],
    },
  };
  studio.tracks = [track];
  return { studio, track, source };
}
function rig() {
  let now = 0;
  const entries: { event: PerformanceEvent; at: number }[] = [];
  const cuts: number[] = [];
  const stem = {
    setTempo() {},
    setPatch() {},
    mix() {},
    forget() {},
    peak() {
      return 0;
    },
    dispose() {},
    cut(at: number) {
      cuts.push(at);
    },
    event(event: PerformanceEvent, at: number) {
      entries.push({ event, at });
    },
  };
  const engine = {
    get now() {
      return now;
    },
    state: 'running',
    async start() {},
    onPanic() {
      return () => {};
    },
    createMixStem() {
      return stem;
    },
  };
  const player = new StudioPlayback(engine as unknown as SynthEngine, true);
  const advance = (seconds: number) => {
    while (now < seconds) {
      now = Math.min(seconds, now + 0.019);
      player['tick']();
    }
  };
  return { player, advance, entries, cuts };
}
test('a materialized lane retains the scene chain on other tracks and validates independent placements on restore', () => {
  const { studio, track, source } = fixture();
  studio.arrangement = [{ id: 'a', sceneId: source, repeats: 2 }];
  const inherited = regionsForTrack(studio, track);
  assert.deepEqual(
    inherited.map((r) => [r.startBeat, r.lengthBeats]),
    [
      [0, 4],
      [4, 4],
    ],
  );
  const edit = setTrackRegions(studio, track.id, [
    { ...inherited[0], startBeat: 9, lengthBeats: 2, offsetBeats: 1 },
  ]);
  assert.equal(arrangementEndBeat(edit), 11);
  assert.deepEqual(
    parseStudio(JSON.parse(JSON.stringify(edit))).tracks[0].regions,
    edit.tracks[0].regions,
  );
  assert.equal(studio.tracks[0].regions, undefined);
  const region = edit.tracks[0].regions![0];
  assert.throws(
    () =>
      parseLinearRegions([region, { ...region, id: 'other', startBeat: 10 }], track.clips, studio),
    /overlap/i,
  );
  assert.throws(
    () => parseLinearRegions([{ ...region, offsetBeats: 4 }], track.clips, studio),
    /offset/i,
  );
  assert.throws(
    () => parseLinearRegions([{ ...region, sceneId: 'gone' }], track.clips, studio),
    /source/i,
  );
  assert.deepEqual(
    removeUnusedAssets({ ...edit, tracks: [{ ...edit.tracks[0], clips: {} }] }).tracks[0].regions,
    [],
  );
});
test('a region-only arrangement seeks, reconstructs pedal-held notes, and loops on the true source clock', async () => {
  const { studio, track, source } = fixture(),
    { player, advance, entries, cuts } = rig();
  const edit = setTrackRegions(studio, track.id, [
    { id: 'one', sceneId: source, startBeat: 2, lengthBeats: 1.75, offsetBeats: 1 },
    { id: 'two', sceneId: source, startBeat: 5, lengthBeats: 5 },
  ]);
  player.setSession(edit);
  try {
    await player.playArrangement();
    advance(0.8);
    assert.equal(entries.length, 0, 'blank opening plays silence');
    advance(1.15);
    assert.deepEqual(
      entries.filter((r) => Math.abs(r.at - 1) < 1e-8).map((r) => r.event.type),
      ['bend', 'sustain', 'noteOn', 'noteOff'],
    );
    advance(1.8);
    assert.ok(entries.some((r) => r.event.type === 'noteOn' && Math.abs(r.at - 1.5) < 1e-8));
    advance(2.32);
    assert.ok(cuts.some((at) => Math.abs(at - 1.875) < 1e-8));
    advance(4.71);
    assert.ok(entries.some((r) => r.event.type === 'noteOn' && Math.abs(r.at - 4.5) < 1e-8));
    advance(5.1);
    assert.equal(player.getSnapshot().mode, 'stopped');
  } finally {
    player.dispose();
  }
  const seek = rig();
  try {
    seek.player.setSession(edit);
    await seek.player.playFromBeat(6);
    assert.deepEqual(
      seek.entries.filter((r) => r.at === 0).map((r) => r.event.type),
      ['bend', 'sustain', 'noteOn', 'noteOff'],
    );
    assert.equal(seek.player.getSnapshot().songBeat, 6);
    await assert.rejects(seek.player.playFromBeat(10), /inside the arrangement/);
  } finally {
    seek.player.dispose();
  }
});
test('arrangement MIDI reproduces slip, pedal latch, empty opening, clipping, repeat and final song beat', () => {
  const { studio, track, source } = fixture();
  const edit = setTrackRegions(studio, track.id, [
    { id: 'slip', sceneId: source, startBeat: 3, lengthBeats: 1.5, offsetBeats: 1 },
    { id: 'loop', sceneId: source, startBeat: 7, lengthBeats: 5 },
  ]);
  const { tracks, ppq } = readFile(encodeArrangementMidi(edit, 120));
  const midi = tracks.slice(1).flat();
  const timing = (status: number) =>
    midi.filter((m) => (m.status & 0xf0) === status).map((m) => m.tick / ppq);
  assert.deepEqual(timing(0x90), [3, 4, 7, 9, 11]);
  assert.ok(
    timing(0x80).some((beat) => beat === 4.5),
    'open note clipped at region end',
  );
  assert.ok(midi.some((m) => m.bytes[0] === 64 && m.bytes[1] === 127 && m.tick === ppq * 3));
  assert.ok(midi.some((m) => m.bytes[0] === 64 && m.bytes[1] === 0 && m.tick === ppq * 3.25));
  assert.equal(tracks[0].at(-1)?.tick, 12 * ppq);
});

test('recording a Session launch after a linear-only tail preserves the gap and plays the new take on detached lanes', async () => {
  const { appendSceneTake } = await import('../src/studio/sceneCapture');
  const { studio, track, source } = fixture();
  const edit = setTrackRegions(studio, track.id, [
    { id: 'earlier', sceneId: source, startBeat: 4, lengthBeats: 2 },
  ]);
  const captured = appendSceneTake(
    edit,
    { launches: [{ sceneId: source, beat: 0 }], tempo: [{ beat: 0, bpm: 120 }], end: 3 },
    120,
  );
  const restored = parseStudio(captured);
  assert.equal(arrangementEndBeat(restored), 9);
  assert.deepEqual(
    restored.tracks[0].regions!.map((r) => [r.startBeat, r.lengthBeats]),
    [
      [4, 2],
      [6, 3],
    ],
  );
  assert.equal(restored.arrangement[0].beats, 6);
  assert.notEqual(restored.arrangement[0].sceneId, source);
});

test('named locators round-trip through project and standard MIDI marker events, without importing generated scene captions', async () => {
  const { setLocator, removeLocator } = await import('../src/studio/locators');
  const { previewMidiSong, buildStudioSong } = await import('../src/composer/songImport');
  const { Track, finishMidi } = await import('../src/loop/smf');
  const { studio, track, source } = fixture();
  const song = setTrackRegions(studio, track.id, [
    { id: 'music', sceneId: source, startBeat: 0, lengthBeats: 4 },
  ]);
  const marked = setLocator(song, { id: 'hook', name: 'First drop', beat: 1.375 });
  assert.equal(parseStudio(marked).locators![0].beat, 1.375);
  assert.throws(() => setLocator(marked, { id: 'two', name: '   ', beat: 0 }), /name/i);
  assert.deepEqual(removeLocator(marked, 'hook').locators, []);
  const exported = encodeArrangementMidi(marked, 120);
  const { tracks, ppq } = readFile(exported);
  assert.ok(
    tracks[0].some(
      (m) =>
        m.meta === 6 && m.tick === 1.375 * ppq && Buffer.from(m.bytes).toString() === 'First drop',
    ),
  );
  const preview = previewMidiSong(exported);
  assert.deepEqual(
    preview.locators?.map(({ name, beat }) => [name, beat]),
    [['First drop', 1.375]],
  );
  const restored = buildStudioSong(preview, preview.parts, 120).studio;
  assert.equal(restored.locators?.[0].name, 'First drop');
  const external = new Track();
  external.meta(10, 6, [...Buffer.from('Verse 2')]);
  external.event(50, [0x90, 65, 104]);
  external.event(120, [0x80, 65, 0]);
  const foreign = previewMidiSong(finishMidi([external.finish(180)], 120));
  assert.equal(foreign.locators?.[0].name, 'Verse 2');
});

test('spill notes retain exact release times across adjacent, phase-aligned placements in MIDI export', () => {
  const { studio, track, source } = fixture();
  const clip = track.clips[source];
  assert.equal(clip.kind, 'synth');
  if (clip.kind !== 'synth') return;
  clip.phrase.layers = [
    {
      id: 'tail',
      events: [
        { beat: 3.5, event: { type: 'noteOn', ...key, velocity: 0.7 } },
        { beat: 4.5, event: { type: 'noteOff', ...key } },
      ],
    },
  ];
  const edit = setTrackRegions(studio, track.id, [
    { id: 'a', sceneId: source, startBeat: 0, lengthBeats: 4 },
    { id: 'b', sceneId: source, startBeat: 4, lengthBeats: 4 },
  ]);
  const { tracks, ppq } = readFile(encodeArrangementMidi(edit, 120));
  const releases = tracks
    .flat()
    .filter((m) => (m.status & 0xf0) === 0x80)
    .map((m) => m.tick / ppq);
  assert.deepEqual(
    releases.sort((a, b) => a - b),
    [4.5, 8],
  );
});
