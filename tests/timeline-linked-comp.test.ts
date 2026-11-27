import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addTimelineTake,
  addTimelineTrack,
  changeWarpMarker,
  emptyTimeline,
  parseTimeline,
  removeTimelineTake,
  removeTimelineTrack,
  setTimelineTrack,
  type TimelineAsset,
  type TimelineState,
} from '../src/timeline/model';
import {
  compLinkedRange,
  forgetPass,
  linkTracks,
  pairTakes,
  removeLinkedSection,
  resolvePass,
  splitLinked,
  unlinkTracks,
} from '../src/timeline/linkedComp';
import { TimelineMixer, type OpenPCM } from '../src/timeline/dsp';
function source(letter: string, duration = 2): TimelineAsset {
  return {
    id: letter.repeat(64),
    name: letter + '.wav',
    bytes: 44 + duration * 32000,
    sampleRate: 16000,
    channels: 1,
    frames: duration * 16000,
    duration,
  };
}
function session(auto = false) {
  let s = addTimelineTrack(addTimelineTrack(emptyTimeline(120), 'Overhead L'), 'Room R');
  for (const [i, t] of s.tracks.entries())
    for (const [j, p] of ['dark', 'bright'].entries())
      s = addTimelineTake(
        s,
        t.id,
        source('abcd'[2 * i + j]),
        0,
        auto ? 'input-take-' + p + '-' + i : p + '-' + i,
      );
  return linkTracks(
    s,
    s.tracks.map((t) => t.id),
    'Room microphones',
  );
}
function shape(s: TimelineState) {
  return s.tracks.map((t) => t.sections.map((c) => [c.takeId, c.startBeat, c.endBeat]));
}
function pairBoth(s: TimelineState) {
  for (const i of [0, 1])
    s = pairTakes(
      s,
      s.compGroups![0],
      'Pass ' + (i + 1),
      s.tracks.map((t) => ({ trackId: t.id, takeId: t.takes[i].id })),
    );
  return s;
}
test('native simultaneous recordings pair by stable recorder ID at different lane indices, and apply a single non-destructive edit', () => {
  let s = session(true);
  const a = s.tracks[0],
    b = s.tracks[1];
  s = setTimelineTrack(s, { ...b, takes: [...b.takes].reverse() });
  const before = JSON.stringify(s),
    group = s.compGroups![0];
  const next = compLinkedRange(s, group, a.id, a.takes[0].id, 1, 3);
  assert.deepEqual(
    shape(next),
    [0, 1].map((i) => [
      ['input-take-bright-' + i, 0, 1],
      ['input-take-dark-' + i, 1, 3],
      ['input-take-bright-' + i, 3, 4],
    ]),
  );
  assert.deepEqual(JSON.stringify(s), before);
  assert.deepEqual(
    next.tracks.map((t) => t.takes),
    s.tracks.map((t) => t.takes),
  );
  assert.deepEqual(parseTimeline(JSON.parse(JSON.stringify(next))), next);
  const split = splitLinked(next, group, 1.75);
  assert.ok(split.tracks.every((t) => t.sections.some((c) => c.startBeat === 1.75)));
  assert.equal(splitLinked(split, group, 1.75), split);
  const trimmed = removeLinkedSection(split, group, split.tracks[0].sections[1]);
  assert.ok(trimmed.tracks.every((t) => t.sections.every((c) => c.startBeat !== 1)));
});
test('explicit take assignments round-trip, missing/short/gapped partners abort atomically and deliberate removals prune references', () => {
  const original = session(),
    a = original.tracks[0],
    b = original.tracks[1],
    group = original.compGroups![0];
  assert.throws(
    () => compLinkedRange(original, group, a.id, a.takes[0].id, 0.5, 2),
    /Missing partner on Room R/,
  );
  let s = pairBoth(original),
    g = s.compGroups![0];
  assert.equal(resolvePass(s, g, b.id, b.takes[0].id).name, 'Pass 1');
  assert.throws(
    () =>
      pairTakes(
        s,
        g,
        'duplicate',
        s.tracks.map((t) => ({ trackId: t.id, takeId: t.takes[0].id })),
      ),
    /already paired/,
  );
  assert.throws(() => linkTracks(s, g.trackIds, 'Duplicate group'), /one comp group/);
  const short = changeWarpMarker(s, b.id, b.takes[0].id, 1, { beat: 2, second: 1 });
  assert.throws(
    () => compLinkedRange(short, g, a.id, a.takes[0].id, 1, 3),
    /Room R does not cover/,
  );
  s = compLinkedRange(s, g, a.id, a.takes[0].id, 1, 2);
  const moved = compLinkedRange(s, g, a.id, a.takes[1].id, 1.25, 1.8, s.tracks[0].sections[1]);
  assert.deepEqual(
    shape(moved),
    [0, 1].map((i) => [
      ['bright-' + i, 0, 1],
      ['bright-' + i, 1.25, 1.8],
      ['bright-' + i, 2, 4],
    ]),
  );
  const gapped = setTimelineTrack(s, { ...s.tracks[1], sections: [] });
  assert.throws(() => splitLinked(gapped, g, 1.6), /No comp section.*Room R/);
  assert.throws(
    () => removeLinkedSection(gapped, g, s.tracks[0].sections[0]),
    /different section boundaries/,
  );
  const missing = removeTimelineTake(s, b.id, b.takes[0].id);
  assert.throws(
    () => compLinkedRange(missing, missing.compGroups![0], a.id, a.takes[0].id, 1, 2),
    /Missing partner/,
  );
  assert.equal(missing.compGroups![0].passes[0].takes.length, 1);
  assert.equal(removeTimelineTrack(s, b.id).compGroups, undefined);
  assert.equal(unlinkTracks(s, g).compGroups, undefined);
  assert.deepEqual(shape(forgetPass(s, g, g.passes[0].id)), shape(s));
});
test('phase-linked WSOLA applies the same correlation offsets to different microphone signals on master and isolated stems', async () => {
  let s = pairBoth(session());
  const rate = 16000;
  const pcm = new Map<string, Float32Array>();
  for (const [i, t] of s.tracks.entries()) {
    const take = t.takes[1];
    const values = new Float32Array(2 * rate);
    for (let n = 0; n < values.length; n++) {
      const x = n / rate;
      // A short negative broadband pulse on two differently pitched backgrounds.
      const pulse = n % 2000 === 933 ? -0.85 : 0;
      values[n] = pulse + 0.06 * Math.sin(2 * Math.PI * x * (i ? 677 : 233));
    }
    pcm.set(take.assetId, values);
    s = changeWarpMarker(s, t.id, take.id, 1, { beat: 4.8, second: 2 });
    const current = s.tracks.find((k) => k.id === t.id)!;
    s = setTimelineTrack(s, { ...current, pan: i ? 1 : -1 });
  }
  const read: OpenPCM = async (a) => ({
    readFrames: async (n, len) => [pcm.get(a.id)!.subarray(n, n + len)],
  });
  async function render(id?: string) {
    const mixer = new TimelineMixer(s, rate, read, id);
    const out = [new Float32Array(32000), new Float32Array(32000)];
    for (let pos = 0; pos < 32000; pos += 983) {
      const size = Math.min(983, 32000 - pos);
      const data = await mixer.read(pos, size);
      out.forEach((v, i) => v.set(data[i], pos));
    }
    return out;
  }
  const master = await render(),
    stem = await render(s.tracks[1].id);
  const pulses = (v: Float32Array) => Array.from(v.keys()).filter((i) => v[i] < -0.54);
  const left = pulses(master[0]),
    right = pulses(master[1]);
  assert.ok(left.length >= 8);
  for (const n of left)
    assert.ok(
      right.some((k) => Math.abs(k - n) <= 1),
      'Left microphone pulse missing from right at ' + n,
    );
  assert.deepEqual(stem[1], master[1]);
  // The room microphone can already contain this take when the near microphone
  // punches in. A staggered region start and a jump midway through playback
  // must recover exactly the same grain alignment as a continuous stem.
  const room = s.tracks[1];
  s = setTimelineTrack(s, {
    ...room,
    sections: room.sections.map((c) => ({ ...c, startBeat: 0.917 })),
  });
  const punched = await render();
  assert.deepEqual(punched[1].subarray(8200), master[1].subarray(8200));
  const random = new TimelineMixer(s, rate, read, room.id);
  for (const [start, count] of [
    [21913, 4083],
    [8535, 742],
    [17481, 3501],
  ]) {
    const [, seek] = await random.read(start, count);
    assert.deepEqual(seek, master[1].subarray(start, start + count));
  }
});
