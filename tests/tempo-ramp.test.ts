import test from 'node:test';
import assert from 'node:assert/strict';
import { ArrangementClock, spliceTempoMap } from '../src/studio/tempoClock';
import { midiTempoEvents } from '../src/studio/tempoMidi';
import {
  addTimelineTake,
  emptyTimeline,
  parseTimeline,
  sliceTakeWarp,
  sourceAtBeat,
} from '../src/timeline/model';
import { TimelineMixer } from '../src/timeline/dsp';
import { makeProject, FACTORY_PRESETS, parseProject, serializeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';

const close = (x: number, y: number, tolerance = 1e-9) =>
  assert.ok(Math.abs(x - y) < tolerance, x + ' vs ' + y);
const tempo = [
  { beat: 0, bpm: 60, rampTo: 180 },
  { beat: 4, bpm: 90, rampTo: 30 },
  { beat: 10, bpm: 120 },
];
test('analytic audio time, seek, negative count-in and jumps under increasing and decreasing BPM', () => {
  const c = new ArrangementClock(tempo);
  close(c.secondsAt(4), 2 * Math.log(3));
  close(c.bpmAt(4, 'left'), 180);
  close(c.bpmAt(4), 90);
  close(c.bpmAt(7), 60);
  close(c.secondsAt(10), 8 * Math.log(3));
  close(c.secondsAt(-0.5), -0.5);
  for (let beat = -2; beat < 16; beat += 0.0097) close(c.beatAt(c.secondsAt(beat)), beat);
  const received: { beat: number; bpm: number }[] = [];
  for (let i = 0; i < 200; i++) c.changes(i / 20, (i + 1) / 20, (p) => received.push(p));
  assert.ok(received.length > 100 && received.length < 800);
  assert.equal(new Set(received.map((p) => p.beat)).size, received.length);
  for (const p of received) close(p.bpm, c.bpmAt(p.beat));
  const excerpt = new ArrangementClock(
    spliceTempoMap([{ points: tempo, from: 1, to: 3.25, at: 0 }]),
  );
  close(excerpt.secondsAt(2.25), c.secondsAt(3.25) - c.secondsAt(1));
  close(excerpt.bpmAt(5), c.bpmAt(3.25));
});
test('SMF stepped tempos approximate the continuous audio clock at arbitrary beats and endpoints', () => {
  const c = new ArrangementClock(tempo),
    ppq = 960,
    end = 11 * ppq;
  const events = midiTempoEvents(tempo, ppq, end);
  let seconds = 0,
    maxError = 0;
  events.forEach((e, i) => {
    const endTick = events[i + 1]?.tick ?? end;
    for (let t = e.tick; t < endTick; t++) {
      const actual = seconds + (((t - e.tick) / ppq) * e.micros) / 1e6;
      maxError = Math.max(maxError, Math.abs(actual - c.secondsAt(t / ppq)));
    }
    seconds += (((endTick - e.tick) / ppq) * e.micros) / 1e6;
  });
  assert.ok(maxError < 0.00025, 'maximum error ' + maxError);
  close(seconds, c.secondsAt(11), 0.000002);
});
test('natural recordings remain sample-aligned under ramps, including trimmed source curves and format 14 reopen', async () => {
  const s = emptyTimeline(60);
  s.tempo = tempo;
  s.lengthBeats = 12;
  const rate = 16000,
    n = rate * 7,
    from = 0.75;
  const original = Float32Array.from(
    { length: n },
    (_, i) => 0.25 * Math.sin(i * 0.14) + 0.11 * Math.sin(i * 0.63),
  );
  const t = addTimelineTake(
    s,
    null,
    {
      name: 'Ramp recording.wav',
      id: 'e'.repeat(64),
      bytes: 44 + 2 * n,
      frames: n,
      channels: 1,
      sampleRate: rate,
      duration: n / rate,
    },
    from,
  );
  const track = t.tracks[0],
    take = track.takes[0];
  const c = new ArrangementClock(tempo),
    start = c.secondsAt(from);
  assert.ok(take.warp[0].tempoRatio);
  for (let b = from; b < 9.3; b += 0.036) close(sourceAtBeat(take, b), c.secondsAt(b) - start);
  const slice = { ...take, startBeat: 2.9, warp: sliceTakeWarp(take, 2.9, 6.7) };
  for (let b = 2.9; b < 6.7; b += 0.013) close(sourceAtBeat(slice, b), sourceAtBeat(take, b));
  track.pan = -1;
  track.gain = 1;
  const mix = new TimelineMixer(t, rate, async () => ({
    readFrames: async (a, n) => [original.slice(a, a + n)],
  }));
  const frame = Math.round(start * rate);
  for (let i = 1000; i < n - 1000; i += 7000) {
    const [left] = await mix.read(frame + i, 256);
    assert.deepEqual(left, original.slice(i, i + 256));
  }
  const project = makeProject(
    'Captured clock',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
  );
  const saved = parseProject({ ...project, timeline: t });
  assert.equal(saved.version, 14);
  assert.deepEqual(parseProject(serializeProject(saved)).timeline, t);
  assert.throws(() => parseTimeline({ ...t, tempo: [{ beat: 0, bpm: 60, rampTo: 0 }] }), /tempo/);
});

test('SMF tempo contains fractional jumps within their exact tick and carries encoding residual through long held sections', () => {
  for (const ppq of [96, 960, 32767]) {
    const offset = 0.56 / ppq;
    const points = [
      { beat: 0, bpm: 10 },
      { beat: 1 + offset, bpm: 1000, rampTo: 450 },
      { beat: 1 + offset + 0.2 / ppq, bpm: 80, rampTo: 135 },
      { beat: 4.5528, bpm: 148.37 },
      { beat: 9.84214, bpm: 123.4567, rampTo: 120.01 },
      { beat: 12, bpm: 133.33333 },
    ];
    const end = 22000 * ppq,
      clock = new ArrangementClock(points);
    const events = midiTempoEvents(points, ppq, end);
    let seconds = 0,
      previousTick = -1;
    for (let i = 0; i < events.length; i++) {
      const e = events[i],
        next = events[i + 1]?.tick ?? end;
      assert.ok(e.tick > previousTick);
      previousTick = e.tick;
      assert.ok(e.micros >= 1 && e.micros <= 0xffffff);
      const probe = (tick: number) =>
        close(
          seconds + (((tick - e.tick) / ppq) * e.micros) / 1e6,
          clock.secondsAt(tick / ppq),
          0.00025,
        );
      if (e.tick < 13 * ppq) for (let t = e.tick; t <= Math.min(13 * ppq, next); t++) probe(t);
      probe(Math.floor((e.tick + next) / 2));
      probe(next);
      seconds += (((next - e.tick) / ppq) * e.micros) / 1e6;
    }
    close(seconds, clock.secondsAt(22000), 0.000011);
  }
  // An old held-only map still exports each original marker, including two
  // fractional changes quantized to the same SMF tick.
  assert.deepEqual(
    midiTempoEvents(
      [
        { beat: 0, bpm: 120 },
        { beat: 0.0001, bpm: 150 },
      ],
      960,
      960,
    ),
    [
      { tick: 0, micros: 500000 },
      { tick: 0, micros: 400000 },
    ],
  );
});

test('setting, sliding and deleting an on-curve warp marker preserves a natural recording throughout a tempo ramp', async () => {
  const { changeWarpMarker } = await import('../src/timeline/model');
  for (const [bpm, rampTo] of [
    [60, 180],
    [240, 40],
  ]) {
    const start = emptyTimeline(bpm);
    start.tempo = [
      { beat: 0, bpm, rampTo },
      { beat: 4, bpm: rampTo },
    ];
    const initial = addTimelineTake(
      start,
      null,
      {
        name: 'Curved recording',
        id: 'c'.repeat(64),
        bytes: 320044,
        frames: 160000,
        channels: 1,
        sampleRate: 16000,
        duration: 10,
      },
      0,
    );
    const track = initial.tracks[0],
      take = track.takes[0];
    const at = (beat: number) => sourceAtBeat(take, beat);
    const inserted = changeWarpMarker(initial, track.id, take.id, null, { beat: 2, second: at(2) });
    const moved = changeWarpMarker(inserted, track.id, take.id, 1, {
      beat: 1.375,
      second: at(1.375),
    });
    const removed = changeWarpMarker(moved, track.id, take.id, 1, null);
    for (const state of [inserted, moved, removed]) {
      const restored = parseTimeline(JSON.parse(JSON.stringify(state))).tracks[0].takes[0];
      for (let beat = 0; beat < 4; beat += 0.0271)
        close(sourceAtBeat(restored, beat), at(beat), 1e-11);
    }
    const twice = changeWarpMarker(inserted, track.id, take.id, null, {
      beat: 3.5,
      second: at(3.5),
    });
    const bothRemoved = changeWarpMarker(
      changeWarpMarker(twice, track.id, take.id, 1, null),
      track.id,
      take.id,
      1,
      null,
    );
    close(bothRemoved.tracks[0].takes[0].warp[0].tempoRatio!, rampTo / bpm);
    assert.deepEqual(Object.keys(removed.tracks[0].takes[0].warp[0]), Object.keys(take.warp[0]));
    assert.equal(changeWarpMarker(initial, track.id, take.id, 0, { beat: 0, second: 0 }), initial);
  }
});
