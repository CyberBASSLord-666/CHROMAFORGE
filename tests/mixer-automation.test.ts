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

test('new native-unit lanes use schema 16, validate scope and coexist with legacy levels and bypass settings', async () => {
  const { mixBase } = await import('../src/studio/mixAutomation');
  const { mixControls, channelMixTargets: mixTargets, legacyMixTarget } = await import('../src/studio/mixTargets');
  const s = emptyStudio(),
    track = newTrack('synth', 'Lead', FACTORY_PRESETS[0]);
  track.id = 'voice';
  s.tracks = [track];
  const addresses = mixTargets.map((target) => ({
    target,
    ...(mixControls[target].scope === 'track' ? { trackId: track.id } : {}),
  }));
  s.automation = addresses.map((address) => ({
    ...address,
    points: [{ beat: 0, value: mixBase(s, address), curve: 'hold' }],
  }));
  const project = makeProject(
    'All sends and inserts',
    track.patch,
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    s,
  );
  assert.equal(project.version, 16);
  assert.deepEqual(parseProject(JSON.stringify(project)).studio, s);
  for (const address of addresses) {
    const { min, max } = mixControls[address.target];
    for (const value of [min - 0.001, max + 0.001]) {
      assert.throws(() =>
        parseMixLanes(
          [{ ...address, points: [{ beat: 0, value, curve: 'linear' }] }],
          new Set(['voice']),
        ),
      );
    }
    assert.throws(() =>
      parseMixLanes(
        [
          {
            ...address,
            trackId: address.trackId ? undefined : 'voice',
            points: [{ beat: 0, value: min, curve: 'hold' }],
          },
        ],
        new Set(['voice']),
      ),
    );
  }
  const old = {
    ...project,
    version: 8,
    studio: { ...s, automation: s.automation.filter((l) => legacyMixTarget(l.target)) },
  };
  assert.equal(parseProject(JSON.stringify(old)).version, 8);
  assert.deepEqual(parseProject(JSON.stringify(old)).studio.automation, old.studio.automation);
});

test('signed exponential curves preserve bipolar zero crossings, sliced shapes, exact boundaries and clock-chased native units', async () => {
  const a = { beat: 0, value: -12, curve: 'exponential' as const },
    b = { beat: 8, value: 12, curve: 'hold' as const };
  const { editLane } = await import('../src/studio/songTimeSlices');
  const s = emptyStudio(),
    lane: MixLane = { target: 'mid', trackId: 'voice', points: [a, b] };
  const cut = editLane(s, lane, [
    { from: 0, to: 2, at: 0 },
    { from: 4, to: Infinity, at: 2 },
  ]);
  for (const t of [0, 1, 1.999, 2, 2.5, 4, 5.999, 7])
    assert.ok(
      Math.abs(mixValueAt(cut.points, t, 0) - mixValueAt(lane.points, t < 2 ? t : t + 2, 0)) <
        1e-10,
    );
  assert.ok(Math.abs(mixValueAt(lane.points, 4, 0)) < 1e-10);
  const clock = new ArrangementClock([
    { beat: 0, bpm: 120 },
    { beat: 3, bpm: 90 },
  ]);
  const calls: number[][] = [];
  const param = {
    cancelAndHoldAtTime() {},
    setValueAtTime: (v: number, t: number) => calls.push([v, t]),
    linearRampToValueAtTime: (v: number, t: number) => calls.push([v, t]),
  } as unknown as AudioParam;
  scheduleMixLane(param, lane, 0, 1, 6, clock, (v) => clock.secondsAt(v), 0.001);
  assert.ok(calls.length > 8);
  for (const [v, t] of calls)
    assert.ok(Math.abs(v - 0.001 * mixValueAt(lane.points, clock.beatAt(t), 0)) < 1e-10);
  assert.equal(calls.at(-1)?.[1], clock.secondsAt(6));
});

test('one freehand stroke replaces only its span, preserves the incoming ramp, and deduplicates repeated snap positions', async () => {
  const { writeMixGesture } = await import('../src/studio/mixAutomation');
  const s = emptyStudio(),
    track = newTrack('synth', 'Voice', FACTORY_PRESETS[0]);
  track.id = 'voice';
  s.tracks = [track];
  s.automation = [
    {
      target: 'echoSend',
      trackId: 'voice',
      points: [
        { beat: 0, value: 0, curve: 'linear' },
        { beat: 4, value: 1, curve: 'linear' },
        { beat: 8, value: 0.3, curve: 'hold' },
      ],
    },
  ];
  const result = writeMixGesture(s, s.automation[0], [
    { beat: 2, value: 0.2, curve: 'linear' },
    { beat: 2, value: 0.4, curve: 'linear' },
    { beat: 6, value: 0.7, curve: 'hold' },
  ]);
  assert.deepEqual(
    result.automation![0].points.map((p) => p.beat),
    [0, 2, 6, 8],
  );
  assert.equal(result.automation![0].points[1].incomingValue, 0.5);
  assert.equal(
    mixValueAt(result.automation![0].points, 1.99, 0),
    mixValueAt(s.automation[0].points, 1.99, 0),
  );
  assert.equal(mixValueAt(result.automation![0].points, 2, 0), 0.4);
  assert.equal(s.automation[0].points.length, 3);
});

test('the echo delay chases musical divisions in seconds during a tempo ramp and across abrupt tempo changes',async()=>{
  const {scheduleEchoDivision}=await import('../src/studio/mixAutomation');
  const lane:MixLane={target:'delayBeats',points:[{beat:2,value:1,curve:'hold'},{beat:5,value:0.5,curve:'hold'}]};
  const clock=new ArrangementClock([{beat:0,bpm:120,rampTo:90},{beat:4,bpm:60},{beat:8,bpm:120}]);
  const calls:{v:number;time:number}[]=[];
  const event=(v:number,time:number)=>calls.push({v,time});
  const param={cancelAndHoldAtTime(){},setValueAtTime:event,linearRampToValueAtTime:event} as unknown as AudioParam;
  scheduleEchoDivision(param,lane,0.25,1,9,clock,beat=>clock.secondsAt(beat));
  const atBeat=(beat:number)=>calls.filter(x=>Math.abs(x.time-clock.secondsAt(beat))<1e-8).map(x=>x.v);
  assert.deepEqual(atBeat(1),[15/clock.bpmAt(1)]);
  assert.deepEqual(atBeat(2),[15/clock.bpmAt(2),60/clock.bpmAt(2)]);
  assert.deepEqual(atBeat(4),[60/90,1]);
  assert.deepEqual(atBeat(5),[1,0.5]);
  assert.deepEqual(atBeat(8),[0.5,0.25]);
  assert.deepEqual(atBeat(9),[0.25]);
  assert.ok(calls.length>40);
});
