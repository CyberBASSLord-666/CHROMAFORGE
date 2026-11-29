import test from 'node:test';
import assert from 'node:assert/strict';
import { FACTORY_PRESETS, makeProject, parseProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack, parseStudio } from '../src/studio/model';
import { ArrangementClock } from '../src/studio/tempoClock';
import {
  editMixPoint,
  mixValueAt,
  parseMixLanes,
  scheduleMixLane,
  type MixLane,
} from '../src/studio/mixAutomation';
const lane: MixLane = {
  target: 'gain',
  trackId: 'voice',
  points: [
    { beat: 1, value: 0.25, curve: 'linear' },
    { beat: 5, value: 1, curve: 'hold' },
    { beat: 9, value: 0.5, curve: 'linear' },
  ],
};
test('mixer lanes follow manual settings before the first point, ramp in beat space and latch the final value', () => {
  assert.equal(mixValueAt(lane.points, 0, 0.81), 0.81);
  assert.equal(mixValueAt(lane.points, 2, 0.81), 0.4375);
  assert.equal(mixValueAt(lane.points, 6, 0.81), 1);
  assert.equal(mixValueAt(lane.points, 20, 0.81), 0.5);
});
test('native automation starts mid-ramp on seek, splits at tempo changes, clips exactly at the range edge', () => {
  const clock = new ArrangementClock([
      { beat: 0, bpm: 120 },
      { beat: 3, bpm: 60 },
    ]),
    calls: {}[] = [];
  const p = {
    cancelAndHoldAtTime: (s: number) => calls.push(['cancel', s]),
    setValueAtTime: (v: number, s: number) => calls.push(['set', v, s]),
    linearRampToValueAtTime: (v: number, s: number) => calls.push(['ramp', v, s]),
  } as unknown as AudioParam;
  scheduleMixLane(p, lane, 0.81, 2, 4, clock, (b) => clock.secondsAt(b), 0.5);
  assert.deepEqual(calls, [
    ['cancel', 1],
    ['set', 0.21875, 1],
    ['ramp', 0.3125, 1.5],
    ['ramp', 0.40625, 2.5],
  ]);
});
test('mixer metadata rejects broken references, duplicate lanes/beat, invalid ranges, and oversized curves', () => {
  const ids = new Set(['voice']);
  for (const bad of [
    [{ ...lane, trackId: 'lost' }],
    [{ ...lane, target: 'masterGain' }],
    [{ ...lane, points: [] }],
    [lane, lane],
    [{ ...lane, points: [...lane.points, lane.points[0]] }],
    [{ target: 'pan', trackId: 'voice', points: [{ beat: 2, value: 1.1, curve: 'hold' }] }],
    [
      {
        ...lane,
        points: Array.from({ length: 513 }, (_, i) => ({ beat: i, value: 0, curve: 'hold' })),
      },
    ],
    [{ target: 'crossfader', points: [{ beat: Infinity, value: 0, curve: 'linear' }] }],
    [{ target: 'masterGain', points: [{ beat: 0, value: 1, curve: 'spline' }] }],
  ])
    assert.throws(() => parseMixLanes(bad, ids));
  assert.deepEqual(parseMixLanes([lane], ids), [lane]);
});
test('point edits round-trip through projects, isolate the prior snapshot and clear the versioned field after deletion', () => {
  const s = emptyStudio(),
    track = newTrack('synth', 'Voice', FACTORY_PRESETS[0]);
  track.id = 'voice';
  s.tracks = [track];
  const addr = { target: 'gain' as const, trackId: 'voice' };
  const first = editMixPoint(s, addr, null, lane.points[0]),
    second = editMixPoint(first, addr, null, lane.points[1]);
  assert.equal(s.automation, undefined);
  assert.equal(first.automation![0].points.length, 1);
  const moved = editMixPoint(second, addr, 5, { beat: 6, value: 0.75, curve: 'linear' });
  assert.throws(
    () => editMixPoint(moved, addr, 6, { beat: 1, value: 1, curve: 'hold' }),
    /already/,
  );
  const p = makeProject(
    'Automation',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    moved,
  );
  assert.equal(p.version, 8);
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(p))).studio.automation, moved.automation);
  assert.equal(
    editMixPoint(editMixPoint(moved, addr, 6, null), addr, 1, null).automation,
    undefined,
  );
  assert.throws(() => parseStudio({ ...moved, tracks: [] }), /missing track/);
});

test('Studio Stage follows arranged mixer level and the master latch at the audible beat, and returns to manual in Session', async () => {
  const { StudioStageFrames } = await import('../src/studio/stageFrames');
  const s = emptyStudio(),
    t = newTrack('synth', 'Lights', FACTORY_PRESETS[0]);
  t.id = 'voice';
  t.gain = 0.8;
  s.tracks = [t];
  s.automation = [lane, { target: 'masterGain', points: [{ beat: 7, value: 0, curve: 'hold' }] }];
  const stage = new StudioStageFrames();
  stage.push('voice', {
    time: 1,
    voices: [{ id: 'a', source: 'x', note: 60, velocity: 0.7, level: 1 }],
  });
  assert.equal(stage.frame(1, s, 2)[0].level, 0.4375);
  assert.equal(stage.frame(1, s, 7).length, 0);
  assert.equal(stage.frame(1, s)[0].level, 0.8);
});

test('all 32 track gains and pans can be automated alongside the master and crossfader', () => {
  const trackIds = new Set(Array.from({ length: 32 }, (_, index) => 'strip-' + (index + 1)));
  const points = [{ beat: 0, value: 0.5, curve: 'hold' }];
  const lanes = [
    ...Array.from(trackIds).flatMap(trackId => ['gain', 'pan'].map(target => ({ target, trackId, points }))),
    ...['masterGain', 'crossfader'].map(target => ({ target, points })),
  ];
  assert.deepEqual(parseMixLanes(lanes, trackIds), lanes);
  assert.throws(() => parseMixLanes([...lanes, lanes[0]], trackIds));
});
