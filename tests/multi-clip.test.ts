import test from 'node:test';
import assert from 'node:assert/strict';
import { editSelectedClips } from '../src/timeline/multiClip';
import {
  addTimelineTake,
  addTimelineTrack,
  emptyTimeline,
  changeComp,
  sourceAtBeat,
  secondsToBeat,
  beatToSeconds,
  splitSection,
  setTimelineTrack,
} from '../src/timeline/model';
import { clipGainAt } from '../src/timeline/clipEnvelope';

function session() {
  let s = emptyTimeline(120);
  s.tempo = [
    { beat: 0, bpm: 75, rampTo: 160 },
    { beat: 6, bpm: 112 },
  ];
  for (const id of ['Guitar', 'Voice']) {
    s = addTimelineTrack(s, id);
    s = addTimelineTake(
      s,
      s.tracks.at(-1)!.id,
      {
        id: 'c'.repeat(64),
        name: 'Take.wav',
        frames: 64000,
        sampleRate: 16000,
        channels: 1,
        duration: 4,
        bytes: 128044,
      },
      0,
    );
  }
  const t = s.tracks[0];
  s = setTimelineTrack(s, splitSection(t, t.sections[0].id, 1));
  s = changeComp(s, s.tracks[1].id, s.tracks[1].takes[0].id, 1, 2);
  return s;
}
test('proportional multi-clip edit retains each shape, skip unselected clips and stops atomically on overflow or missing clips', () => {
  const s = session(),
    [a, b] = s.tracks;
  const which = new Map([
    [a.id, new Set([a.sections[0].id])],
    [b.id, new Set([b.sections[1].id])],
  ]);
  const curve = [
    { second: 0, gain: 1.3, curve: 'hold' as const },
    { second: 1, gain: 0.5, curve: 'linear' as const },
  ];
  a.sections[0].volumeEnvelope = curve;
  const before = structuredClone(s);
  const scaled = editSelectedClips(s, which, { kind: 'scale', percent: 50 });
  assert.deepEqual(s, before);
  assert.deepEqual(
    scaled.tracks[0].sections[0].volumeEnvelope,
    curve.map((p) => ({ ...p, gain: p.gain * 0.5 })),
  );
  assert.equal(scaled.tracks[0].sections[1].volumeEnvelope, undefined);
  assert.equal(scaled.tracks[1].sections[1].volumeEnvelope![0].gain, 0.5);
  assert.throws(() => editSelectedClips(s, which, { kind: 'scale', percent: 200 }), /Guitar.*200%/);
  assert.throws(
    () =>
      editSelectedClips(s, new Map([...which, ['missing', new Set(['missing'])]]), {
        kind: 'level',
        percent: 20,
      }),
    /removed/,
  );
  assert.deepEqual(s, before);
  const unity = editSelectedClips(scaled, which, { kind: 'level', percent: 100 });
  assert.equal(unity.tracks[0].sections[0].volumeEnvelope, undefined);
  assert.equal(editSelectedClips(unity, which, { kind: 'scale', percent: 100 }), unity);
});
test('clip-relative edge fades place endpoints in playback milliseconds on a ramp, allow a single shared peak, and preserve unselected material', () => {
  const s = session(),
    [a, b] = s.tracks;
  const c = a.sections[0],
    d = b.sections[1];
  const which = new Map([
    [a.id, new Set([c.id])],
    [b.id, new Set([d.id])],
  ]);
  let out = editSelectedClips(s, which, { kind: 'fades', inMs: 80, outMs: 120 });
  for (const [t, sec] of [
    [out.tracks[0], out.tracks[0].sections[0]],
    [out.tracks[1], out.tracks[1].sections[1]],
  ] as const) {
    const take = t.takes.find((t) => t.id === sec.takeId)!;
    const start = beatToSeconds(sec.startBeat, out.tempo),
      end = beatToSeconds(sec.endBeat, out.tempo);
    for (const [time, expected] of [
      [start, 0],
      [start + 0.08, 1],
      [end - 0.12, 1],
      [end, 0],
    ]) {
      const actual = clipGainAt(
        sec.volumeEnvelope!,
        sourceAtBeat(take, secondsToBeat(time, out.tempo)),
      );
      assert.ok(Math.abs(actual - expected) < 1e-9);
    }
  }
  const length = (beatToSeconds(c.endBeat, s.tempo) - beatToSeconds(c.startBeat, s.tempo)) * 1000;
  out = editSelectedClips(s, new Map([[a.id, new Set([c.id])]]), {
    kind: 'fades',
    inMs: length / 2,
    outMs: length / 2,
  });
  assert.deepEqual(
    out.tracks[0].sections[0].volumeEnvelope!.map((p) => p.gain),
    [0, 1, 0],
  );
  assert.throws(
    () => editSelectedClips(s, which, { kind: 'fades', inMs: 6500, outMs: 10 }),
    /shorten|shorter/i,
  );
  assert.throws(
    () => editSelectedClips(s, which, { kind: 'fades', inMs: NaN, outMs: 0 }),
    /positive/,
  );
});
