import test from 'node:test';
import assert from 'node:assert/strict';
import { newId } from '../src/model/types';
import { editAudioTime, editTimelineSongTime } from '../src/timeline/songTime';
import {
  addTimelineTake,
  addTimelineTrack,
  beatToSeconds,
  changeComp,
  emptyTimeline,
  parseTimeline,
  sourceAtBeat,
  type TimelineState,
} from '../src/timeline/model';
import { linkTracks, pairTakes, resolvePass } from '../src/timeline/linkedComp';
import { TimelineMixer } from '../src/timeline/dsp';
import type { StudioState } from '../src/studio/model';

const rate = 16000;
function fixture() {
  const s = emptyTimeline(120);
  s.lengthBeats = 8;
  s.tempo = [
    { beat: 0, bpm: 120 },
    { beat: 2, bpm: 60 },
    { beat: 5, bpm: 180 },
  ];
  const input = addTimelineTake(
    s,
    null,
    {
      name: 'take.wav',
      id: 'a'.repeat(64),
      bytes: 44 + 4 * rate * 2,
      sampleRate: rate,
      frames: 4 * rate,
      channels: 1,
      duration: 4,
    },
    0,
  );
  const track = input.tracks[0];
  track.pan = -1;
  return parseTimeline({ ...input, lengthBeats: 8, punch: { startBeat: 1.5, endBeat: 4.5 } });
}
function valueAt(s: TimelineState, beat: number, trackIndex = 0) {
  const track = s.tracks[trackIndex];
  const sec = track.sections.find((section) => section.startBeat <= beat && section.endBeat > beat);
  return sec && sourceAtBeat(track.takes.find((t) => t.id === sec.takeId)!, beat);
}
function near(actual: number | undefined, expected: number | undefined) {
  if (expected === undefined) return assert.equal(actual, undefined);
  assert.ok(
    actual !== undefined && Math.abs(actual - expected) < 1e-10,
    String(actual) + ' vs ' + expected,
  );
}
const bounds = (s: TimelineState) => s.tracks[0].sections.map((c) => [c.startBeat, c.endBeat]);

test('insert, delete and duplicate on fractional audio beats preserve warped source positions, punch and stepped tempo', () => {
  const before = fixture(),
    take = before.tracks[0].takes[0];
  take.warp.splice(1, 0, { beat: 1, second: 0.72 });
  const original = JSON.stringify(before);
  const [a, b] = [1.25, 3.75],
    delta = b - a;
  const span = beatToSeconds(b, before.tempo) - beatToSeconds(a, before.tempo);
  for (const kind of ['insert', 'delete', 'duplicate'] as const) {
    const out = editAudioTime(before, { kind, start: a, end: b });
    assert.deepEqual(parseTimeline(JSON.parse(JSON.stringify(out))), out);
    assert.deepEqual(out.assets, before.assets);
    assert.deepEqual(
      out.punch,
      kind === 'insert'
        ? { startBeat: 4, endBeat: 7 }
        : kind === 'delete'
          ? { startBeat: 1.25, endBeat: 2 }
          : { startBeat: 1.5, endBeat: 7 },
    );
    assert.equal(out.lengthBeats, kind === 'delete' ? 5.5 : 10.5);
    for (let beat = 0.03125; beat < out.lengthBeats; beat += 0.0625) {
      let source: number | undefined;
      if (kind === 'insert') source = beat < a ? beat : beat < b ? undefined : beat - delta;
      if (kind === 'delete') source = beat < a ? beat : beat + delta;
      if (kind === 'duplicate') source = beat < b ? beat : beat - delta;
      near(valueAt(out, beat), source === undefined ? undefined : valueAt(before, source));
      if (source === undefined) continue;
      const shift =
        kind === 'insert'
          ? beat >= b
            ? delta * 0.5
            : 0
          : kind === 'delete'
            ? beat >= a
              ? -span
              : 0
            : beat >= b
              ? span
              : 0;
      near(beatToSeconds(beat, out.tempo), beatToSeconds(source, before.tempo) + shift);
    }
  }
  assert.equal(JSON.stringify(before), original);
});

test('mixed ruler converts independent tempos and keeps new silence, resumed WAV and old warp anchors aligned in seconds', () => {
  const before = fixture();
  const studio = {
    conductor: {
      tempo: [
        { beat: 0, bpm: 60 },
        { beat: 2, bpm: 120 },
      ],
      meter: [],
    },
  } as StudioState;
  const next = {
    conductor: {
      tempo: [
        { beat: 0, bpm: 60 },
        { beat: 4, bpm: 120 },
      ],
      meter: [],
    },
  } as StudioState;
  // Studio beats 2–4 formerly took one second but inserted silence uses the preceding 60 BPM.
  const out = editTimelineSongTime(before, studio, next, { kind: 'insert', start: 2, end: 4 }, 120);
  near(beatToSeconds(out.tracks[0].sections[0].endBeat, out.tempo), 2);
  near(beatToSeconds(out.tracks[0].sections[1].startBeat, out.tempo), 4);
  near(sourceAtBeat(out.tracks[0].takes[1], out.tracks[0].sections[1].startBeat), 2);
  const edge = editAudioTime(before, { kind: 'insert', start: 2, end: 3 }, 0.5);
  assert.deepEqual(edge.tempo, [
    { beat: 0, bpm: 120 },
    { beat: 3, bpm: 60 },
    { beat: 6, bpm: 180 },
  ]);
  const cut = editAudioTime(before, { kind: 'delete', start: 0, end: 2 });
  assert.equal(cut.tempo[0].bpm, 60);
  const empty = editAudioTime(before, { kind: 'delete', start: 0, end: 20 });
  assert.equal(empty.punch, undefined);
  assert.equal(empty.tracks[0].takes.length, 0);
  assert.equal(empty.lengthBeats, 1);
  assert.equal(editAudioTime(before, { kind: 'delete', start: 9, end: 11 }), before);
});

test('all discarded, alternate and paired microphone lanes follow both implicit and manual group edits', () => {
  for (const implicit of [false, true]) {
    let s = addTimelineTrack(addTimelineTrack(emptyTimeline(120), 'Lead'), 'Room');
    const asset = fixture().assets[0];
    for (const [index, track] of s.tracks.entries()) {
      for (const [takeIndex, takeName] of ['A', 'B'].entries()) {
        const id = implicit
          ? 'input-take-' + takeName + '-' + index
          : 'take-' + takeIndex + '-' + index;
        s = addTimelineTake(s, track.id, asset, 0, id);
      }
      s = changeComp(s, track.id, s.tracks[index].takes[0].id, 0, 2);
    }
    s = linkTracks(
      s,
      s.tracks.map((t) => t.id),
      'Pair',
    );
    if (!implicit) {
      for (const [i, name] of ['A', 'B'].entries())
        s = pairTakes(
          s,
          s.compGroups![0],
          name,
          s.tracks.map((t) => ({ trackId: t.id, takeId: t.takes[i].id })),
        );
    }
    let out = editAudioTime(s, { kind: 'duplicate', start: 1, end: 3 });
    out = parseTimeline(JSON.parse(JSON.stringify(out)));
    assert.deepEqual(bounds(out), [
      [0, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 10],
    ]);
    for (const track of out.tracks) {
      assert.equal(track.takes.length, 6, 'includes both the active comp and alternate lanes');
      for (const take of track.takes) {
        const mates = resolvePass(out, out.compGroups![0], track.id, take.id).members;
        assert.equal(mates.length, 2);
        assert.ok(mates.every((m) => m.take && m.take.startBeat === take.startBeat));
        assert.deepEqual(mates[0].take!.warp, mates[1].take!.warp);
      }
    }
  }
});

test('splits reuse original PCM, repeat exact transient samples after a tempo change, and insert silence in the actual mixer', async () => {
  const before = fixture();
  const impulses = new Float32Array(4 * rate);
  for (const sec of [0.375, 1.25, 2.5, 3.7]) impulses[Math.round(sec * rate)] = 0.625;
  const open = async () => ({
    readFrames: async (start: number, n: number) => [impulses.slice(start, start + n)],
  });
  // The selection spans old seconds 0.5–2.0 (Timeline beat 1 to 3).
  for (const [kind, expected] of [
    ['duplicate', [0.375, 1.25, 2.75, 4, 5.2]],
    ['delete', [0.375, 1, 2.2]],
    ['insert', [0.375, 2.25, 3.5, 4.7]],
  ] as const) {
    const out = editAudioTime(before, { kind, start: 1, end: 3 });
    const mix = new TimelineMixer(out, rate, open);
    const peaks: number[] = [];
    const total = Math.ceil(beatToSeconds(out.lengthBeats, out.tempo) * rate);
    for (let i = 0; i < total; i += 2048) {
      const [left] = await mix.read(i, Math.min(2048, total - i));
      for (let j = 0; j < left.length; j++) if (left[j] > 0.3) peaks.push(i + j);
    }
    assert.deepEqual(
      peaks,
      expected.map((sec) => Math.round(sec * rate)),
      kind,
    );
  }
});

test('over-capacity splits leave the entire source untouched', () => {
  const s = fixture(),
    track = s.tracks[0];
  while (track.takes.length < 64) track.takes.push({ ...track.takes[0], id: newId() });
  const before = JSON.stringify(s);
  assert.throws(() => editAudioTime(s, { kind: 'insert', start: 1, end: 2 }), /128 take lanes/);
  assert.equal(JSON.stringify(s), before);
});

test('offset microphone recordings keep their original pairing when neither take is split', () => {
  const asset = { ...fixture().assets[0], duration: 0.5, frames: rate / 2, bytes: rate + 44 };
  for (const automatic of [false, true]) {
    let s = addTimelineTrack(addTimelineTrack(emptyTimeline(120), 'L'), 'R');
    for (const [i, t] of s.tracks.entries())
      s = addTimelineTake(
        s,
        t.id,
        asset,
        i * 4,
        (automatic ? 'input-take-offset-' : 'manual-') + i,
      );
    s = linkTracks(
      s,
      s.tracks.map((t) => t.id),
      'Pair',
    );
    if (!automatic)
      s = pairTakes(
        s,
        s.compGroups![0],
        'Offset pass',
        s.tracks.map((t) => ({ trackId: t.id, takeId: t.takes[0].id })),
      );
    const out = editAudioTime(s, { kind: 'insert', start: 2, end: 3 });
    const pair = resolvePass(out, out.compGroups![0], out.tracks[0].id, out.tracks[0].takes[0].id);
    assert.deepEqual(
      pair.members.map((m) => m.take!.startBeat),
      [0, 5],
    );
    assert.deepEqual(
      pair.members.map((m) => m.take!.id),
      s.tracks.map((t) => t.takes[0].id),
    );
  }
});

test('reference picture and source-relative clip level survive a portable ripple edit', () => {
  const s = fixture();
  s.picture = { name: 'Reference.mp4', bytes: 3300, digest: 'c'.repeat(64), fps: 24 };
  s.tracks[0].sections[0].volumeEnvelope = [
    { second: 0.25, gain: 0.4, curve: 'hold' },
    { second: 2, gain: 1.25, curve: 'linear' },
  ];
  s.tracks[0].sections[0].panEnvelope = [{second: 1, pan: -0.7, curve: 'linear'}];
  const result = editAudioTime(s, { kind: 'duplicate', start: 1, end: 3 });
  const reopened = parseTimeline(JSON.parse(JSON.stringify(result)));
  assert.deepEqual(reopened.picture, s.picture);
  for (const c of reopened.tracks[0].sections) {
    assert.deepEqual(c.volumeEnvelope, s.tracks[0].sections[0].volumeEnvelope);
    assert.deepEqual(c.panEnvelope, s.tracks[0].sections[0].panEnvelope);
  }
});
