import test from 'node:test';
import assert from 'node:assert/strict';
import { TimelineMixer } from '../src/timeline/dsp';
import { linkTracks, pairTakes, resolvePass } from '../src/timeline/linkedComp';
import {
  addTimelineTake,
  addTimelineTrack,
  beatToSeconds,
  emptyTimeline,
  parseTimeline,
  removeTimelineTake,
  removeTimelineTrack,
  secondsToBeat,
  sourceAtBeat,
  type TimelineState,
} from '../src/timeline/model';
import {
  copyTimelineSongTime,
  editAudioTime,
  pasteTimelineSongTime,
} from '../src/timeline/songTime';
import type { StudioState } from '../src/studio/model';
import { studioSecondsToBeat } from '../src/studio/conductor';

const rate = 16000;
const studio = { conductor: { tempo: [], meter: [] } } as unknown as StudioState;
function microphoneSession(linked = false, captured = false) {
  let s = addTimelineTrack(addTimelineTrack(emptyTimeline(120), 'Close'), 'Room');
  const asset = {
    id: 'a'.repeat(64),
    name: 'Microphones.wav',
    sampleRate: rate,
    channels: 1 as const,
    duration: 4,
    frames: 4 * rate,
    bytes: 44 + 8 * rate,
  };
  for (const [i, track] of s.tracks.entries()) {
    s = addTimelineTake(
      s,
      track.id,
      asset,
      0,
      captured ? 'input-take-original-' + i : 'manual-' + i,
    );
    if (i === 1) s.tracks[i].mute = true;
    s.tracks[i].pan = -1;
  }
  s.lengthBeats = 12;
  s.tempo = [
    { beat: 0, bpm: 120 },
    { beat: 2, bpm: 60 },
    { beat: 5, bpm: 180 },
  ];
  s.punch = { startBeat: 5.5, endBeat: 7.5 };
  if (linked) {
    s = linkTracks(
      s,
      s.tracks.map((t) => t.id),
      'Microphone pair',
    );
    if (!captured)
      s = pairTakes(
        s,
        s.compGroups![0],
        'Backing',
        s.tracks.map((t) => ({ trackId: t.id, takeId: t.takes[0].id })),
      );
  }
  return parseTimeline(s);
}

function sourceAt(s: TimelineState, beat: number) {
  const t = s.tracks[0];
  const section = t.sections.find((piece) => piece.startBeat <= beat && beat < piece.endBeat);
  return section && sourceAtBeat(t.takes.find((take) => take.id === section.takeId)!, beat);
}

function near(a: number | undefined, b: number | undefined) {
  if (a === undefined || b === undefined) return assert.equal(a, b);
  assert.ok(Math.abs(a - b) < 1e-9, a + ' and ' + b + ' should agree');
}

test('an independent fractional paste repeats the copied wall time and source samples on two different clocks', () => {
  const source = microphoneSession();
  source.tracks[0].takes[0].warp.splice(1, 0, { beat: 3, second: 1.7 });
  const envelope = [{ second: 1.2, gain: 0.75, curve: 'hold' as const }];
  source.tracks[0].sections[0].volumeEnvelope = envelope;
  const pan = [{second: 1.2, pan: -0.25, curve: 'linear' as const}];
  source.tracks[0].sections[0].panEnvelope = pan;
  const original = structuredClone(source);
  // Studio beats 1.5–4.0 at 120 BPM are audio beats 1.5–3. Paste later, at audio beat 5.75.
  const clip = copyTimelineSongTime(source, studio, 1.5, 4, 120);
  const atSong = 8.5;
  const at = secondsToBeat(atSong / 2, source.tempo);
  const beforeSeconds = atSong / 2;
  const duration = (4 - 1.5) / 2;
  const out = pasteTimelineSongTime(source, studio, clip, atSong, 120);
  assert.deepEqual(parseTimeline(JSON.parse(JSON.stringify(out))), out);
  assert.deepEqual(out.assets, source.assets);
  near(beatToSeconds(at + clip.lengthBeats, out.tempo), beforeSeconds + duration);
  near(
    beatToSeconds(out.lengthBeats, out.tempo),
    beatToSeconds(source.lengthBeats, source.tempo) + duration,
  );
  for (let second = 0.0221; second < 6.25; second += 0.016) {
    const oldSecond =
      second < beforeSeconds
        ? second
        : second < beforeSeconds + duration
          ? second - beforeSeconds + 0.75
          : second - duration;
    near(
      sourceAt(out, secondsToBeat(second, out.tempo)),
      sourceAt(source, secondsToBeat(oldSecond, source.tempo)),
    );
  }
  const pasted = out.tracks[0].sections.find((c) => c.startBeat === at)!;
  assert.deepEqual(pasted.volumeEnvelope, envelope);
  assert.deepEqual(pasted.panEnvelope, pan);
  near(out.punch!.startBeat, source.punch!.startBeat);
  near(out.punch!.endBeat, source.punch!.endBeat + clip.lengthBeats);
  assert.deepEqual(source, original);
  // The original is edited in-place here deliberately: the clipboard owns a snapshot.
  envelope[0].gain = 0.2;
  assert.equal(clip.tracks[0].sections[0].volumeEnvelope![0].gain, 0.75);
});

test('cut then paste restores removed audio, recreates manual and recorder pairings, and permits repeated paste after undo', () => {
  for (const captured of [false, true]) {
    const source = microphoneSession(true, captured);
    const clip = copyTimelineSongTime(source, studio, 0, 12, 120);
    const before = structuredClone(clip);
    const cut = editAudioTime(source, {
      kind: 'delete',
      start: 0,
      end: secondsToBeat(6, source.tempo),
    });
    assert.ok(cut.tracks.every((t) => !t.takes.length));
    const first = pasteTimelineSongTime(cut, studio, clip, 1, 120);
    const pasted = pasteTimelineSongTime(first, studio, clip, 1, 120);
    assert.equal(pasted.tracks[0].takes.length, 2);
    assert.equal(new Set(pasted.tracks[0].takes.map((t) => t.id)).size, 2);
    for (const take of pasted.tracks[0].takes) {
      const pair = resolvePass(pasted, pasted.compGroups![0], pasted.tracks[0].id, take.id);
      assert.equal(pair.name, captured ? 'Recorded pass' : 'Backing');
      const members = pair.members.map((t) => t.take);
      assert.ok(members.every((m) => m && m.startBeat === take.startBeat));
    }
    assert.deepEqual(clip, before);
    const restored = pasteTimelineSongTime(cut, studio, clip, 1, 120);
    assert.deepEqual(
      restored.tracks[0].takes.map(({ startBeat, warp }) => ({ startBeat, warp })),
      first.tracks[0].takes.map(({ startBeat, warp }) => ({ startBeat, warp })),
    );
  }
});

test('source metadata returns after all takes are deleted; stale track identity and capacity reject atomically', () => {
  const src = microphoneSession();
  const clip = copyTimelineSongTime(src, studio, 0, 2, 120);
  const erased = src.tracks.reduce(
    (s, track) => removeTimelineTake(s, track.id, track.takes[0].id),
    src,
  );
  assert.equal(erased.assets.length, 0);
  const out = pasteTimelineSongTime(erased, studio, clip, 1, 120);
  assert.deepEqual(out.assets, src.assets);
  const gone = removeTimelineTrack(erased, src.tracks[0].id);
  const snapshot = JSON.stringify(gone);
  assert.throws(() => pasteTimelineSongTime(gone, studio, clip, 0, 120), /Close.*removed/);
  assert.equal(JSON.stringify(gone), snapshot);
  const full = structuredClone(src);
  while (full.tracks[0].takes.length < 64)
    full.tracks[0].takes.push({
      ...full.tracks[0].takes[0],
      id: 'more-' + full.tracks[0].takes.length,
    });
  const old = JSON.stringify(full);
  assert.throws(() => pasteTimelineSongTime(full, studio, clip, 0, 120), /64 take lanes/);
  assert.equal(JSON.stringify(full), old);
});

test('real mixer plays the pasted transient on its independently chosen beat, retaining source silence and original following take', async () => {
  const s = microphoneSession();
  // A natural four-second recording follows the session's stepped tempo.
  for (const t of s.tracks) {
    t.takes[0].warp = [
      { beat: 0, second: 0 },
      { beat: 2, second: 1 },
      { beat: 5, second: 4 },
    ];
    t.sections[0].endBeat = 5;
  }
  const clip = copyTimelineSongTime(s, studio, 1, 4, 120); // wall seconds 0.5–2.
  const out = pasteTimelineSongTime(s, studio, clip, 7, 120); // wall second 3.5, inside another region.
  const pcm = new Float32Array(4 * rate);
  // All three transient positions fall exactly on output sample boundaries.
  pcm[Math.round(1.25 * rate)] = 0.6;
  pcm[Math.round(3.75 * rate)] = 0.7;
  const mixer = new TimelineMixer(out, rate, async () => ({
    readFrames: async (start, frames) => [pcm.slice(start, start + frames)],
  }));
  const end = Math.ceil(beatToSeconds(out.lengthBeats, out.tempo) * rate);
  const impulses: number[] = [];
  for (let i = 0; i < end; i += 2048) {
    const [left] = await mixer.read(i, Math.min(2048, end - i));
    for (let j = 0; j < left.length; j++) if (left[j] > 0.45) impulses.push(i + j);
  }
  assert.deepEqual(
    impulses,
    [1.25, 4.25, 5.25].map((t) => Math.round(t * rate)),
  );
});

test('pasting within a continuous ramp preserves original PCM across copied and surviving intervals', async () => {
  const asset = microphoneSession().assets[0];
  const timeline = emptyTimeline(120);
  timeline.lengthBeats = 12;
  timeline.tempo = [
    { beat: 0, bpm: 60, rampTo: 180 },
    { beat: 8, bpm: 95 },
  ];
  const source = addTimelineTake(timeline, null, asset, 0);
  source.tracks[0].pan = -1;
  assert.ok(source.tracks[0].takes[0].warp[0].tempoRatio);
  // At a constant Studio 120 BPM these are exact quarter-second boundaries,
  // falling at fractional beats inside the audio Timeline's independent ramp.
  const clip = copyTimelineSongTime(source, studio, 1.5, 3.5, 120);
  const out = pasteTimelineSongTime(source, studio, clip, 5, 120);
  assert.deepEqual(parseTimeline(JSON.parse(JSON.stringify(out))), out);
  const pcm = Float32Array.from(
    { length: asset.frames },
    (_, i) => 0.4 * Math.sin(i * 0.27 + Math.sin(i * 0.001) * 3),
  );
  const mixer = new TimelineMixer(out, rate, async () => ({
    readFrames: async (start, frames) => [pcm.slice(start, start + frames)],
  }));
  const pasted = Math.round(2.5 * rate);
  const segment = rate;
  const firstSource = Math.round(0.75 * rate);
  const end = asset.frames + segment;
  let peakError = 0,
    checked = 0;
  for (let i = 0; i < end; i += 1024) {
    const [left] = await mixer.read(i, Math.min(1024, end - i));
    for (let j = 0; j < left.length; j++) {
      const f = i + j;
      // Allow the deliberate short anti-click fades at comp boundaries.
      if ([0, pasted, pasted + segment, end].some((join) => Math.abs(f - join) < rate * 0.02))
        continue;
      const old = f < pasted ? f : f < pasted + segment ? firstSource + f - pasted : f - segment;
      peakError = Math.max(peakError, Math.abs(left[j] - pcm[old]));
      checked++;
    }
  }
  assert.ok(checked > 76000);
  assert.ok(peakError < 1e-6, 'Peak sample error ' + peakError);
});

test('an empty range and a range past the last audio lane retain source tempo and destination clocks', () => {
  const source = microphoneSession();
  const clip = copyTimelineSongTime(source, studio, 18, 20, 120);
  assert.equal(clip.tracks.length, 0);
  const out = pasteTimelineSongTime(source, studio, clip, 0.5, 120);
  near(beatToSeconds(0.5 + clip.lengthBeats, out.tempo), 1.25);
  near(sourceAt(out, 0.5), undefined);
  const write = pasteTimelineSongTime(
    source,
    studio,
    copyTimelineSongTime(source, studio, 0, 2, 120),
    24,
    120,
  );
  const dest = secondsToBeat(12, source.tempo);
  near(beatToSeconds(dest, write.tempo), 12);
  near(sourceAt(write, dest), 0);
  assert.deepEqual(
    source.tracks[0].takes.map((t) => t.startBeat),
    [0],
  );
});

test('a take start copied through two independent tempo ramps pastes exactly at beat zero', () => {
  const initial = emptyTimeline(90);
  initial.tempo = [
    { beat: 0, bpm: 75, rampTo: 97 },
    { beat: 6, bpm: 115 },
  ];
  const before = addTimelineTake(initial, null, microphoneSession().assets[0], 0.0816);
  const conductor = {
    conductor: {
      tempo: [
        { beat: 0, bpm: 69, rampTo: 131 },
        { beat: 7, bpm: 131 },
      ],
      meter: [],
    },
  } as unknown as StudioState;
  const start = studioSecondsToBeat(conductor, beatToSeconds(0.0816, before.tempo), 127);
  const selection = copyTimelineSongTime(before, conductor, start, start + 1, 127);
  assert.equal(selection.tracks[0].takes[0].startBeat, 0);
  const after = pasteTimelineSongTime(before, conductor, selection, 0, 127);
  assert.equal(after.tracks[0].sections[0].startBeat, 0);
});
