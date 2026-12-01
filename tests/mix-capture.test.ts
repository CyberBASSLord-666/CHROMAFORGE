import test from 'node:test';
import assert from 'node:assert/strict';
import { FACTORY_PRESETS } from '../src/model';
import { emptyStudio, newTrack, parseStudio, type StudioState } from '../src/studio/model';
import { emptyTimeline } from '../src/timeline/model';
import { ArrangementHistory } from '../src/studio/arrangementHistory';
import { appendSceneTake } from '../src/studio/sceneCapture';
import { arrangementEndBeat } from '../src/studio/conductor';
import { neutralChannel } from '../src/studio/channelSettings';
import { defaultRouting } from '../src/studio/routing';
import { mixControls, channelMixTargets as mixTargets, mixBase, type MixAddress } from '../src/studio/mixTargets';
import { mixKey, mixValueAt, MIX_LIMITS, type MixPoint } from '../src/studio/mixAutomation';
import { MixCapture, applyMixTake, simplifyMixCapture, sameMixStructure,
  MIX_CAPTURE_TOLERANCE } from '../src/studio/mixCapture';

function fixture() {
  const s = emptyStudio();
  const t = newTrack('synth', 'Voice', FACTORY_PRESETS[0]);
  t.id = 'voice';
  t.devices = { ...neutralChannel, compressor: true };
  s.tracks = [t];
  s.arrangement = [{ id: 'section', sceneId: s.scenes[0].id, repeats: 2 }];
  return s;
}
const gain = { target: 'gain', trackId: 'voice' } as const;
function gainAt(s: StudioState, value: number) {
  return { ...s, tracks: s.tracks.map((t) => ({ ...t, gain: value })) };
}
function laneAt(s: StudioState, address: MixAddress, beat: number) {
  const lane = s.automation?.find((lane) => mixKey(lane) === mixKey(address));
  return mixValueAt(lane?.points ?? [], beat, mixBase(s, address));
}

test('Latch captures the first moved lane, holds its last level, and restores the original static mix after the range', () => {
  const s = fixture(), recorder = new MixCapture();
  recorder.start(s, 1, 'arrangement', { mode: 'latch' });
  assert.equal(recorder.overrides(gain), false);
  recorder.advance(2);
  recorder.edit(gainAt(s, 0.25), 2);
  assert.equal(recorder.overrides(gain), true);
  recorder.advance(4);
  recorder.finish(6);
  const result = applyMixTake(s, recorder.getSnapshot().take!);
  assert.equal(result.tracks, s.tracks);
  assert.equal(result.tracks[0].gain, 0.72);
  for (const beat of [0, 1, 1.9999, 6, 7, 100]) assert.equal(laneAt(result, gain, beat), 0.72);
  for (const beat of [2, 3, 5.9999]) assert.equal(laneAt(result, gain, beat), 0.25);
  assert.equal(s.automation, undefined);
});

test('Write records the selected control from the start even without a movement; Latch leaves untouched lanes intact', () => {
  const s = fixture(), write = new MixCapture(), latch = new MixCapture();
  assert.throws(() => write.start(s, 1, 'arrangement', { mode: 'write' }), /Choose/);
  write.start(s, 1, 'arrangement', { mode: 'write', addresses: [gain] });
  assert.equal(write.overrides(gain), true);
  write.finish(4);
  const lane = write.getSnapshot().take!.lanes[0];
  assert.deepEqual(lane.points, [
    { beat: 1, value: 0.72, curve: 'linear' }, { beat: 4, value: 0.72, curve: 'hold' },
  ]);
  latch.start(s, 1, 'arrangement', { mode: 'latch' });
  latch.finish(4);
  assert.equal(latch.getSnapshot().mode, 'idle');
  assert.equal(latch.getSnapshot().take, undefined);
});

test('recorded seams preserve both sides of a signed exponential envelope and every unrelated lane', () => {
  const s = fixture();
  const pan = { target: 'pan', trackId: 'voice' } as const;
  s.automation = [
    { ...pan, points: [
      { beat: 0, value: -1, curve: 'exponential' },
      { beat: 8, value: 1, curve: 'linear' },
      { beat: 12, value: -0.5, curve: 'hold' },
    ] },
    { ...gain, points: [{ beat: 0, value: 0.3, curve: 'hold' }] },
  ];
  const result = applyMixTake(s, {
    transport: 'arrangement', start: 2, end: 6,
    lanes: [{ ...pan, points: [
      { beat: 2, value: 0.4, curve: 'linear' },
      { beat: 4, value: -0.6, curve: 'linear' },
      { beat: 6, value: -0.6, curve: 'hold' },
    ] }],
  });
  for (const beat of [0, 0.125, 1, 1.99999, 6, 6.001, 7, 8, 9, 12, 19])
    assert.ok(Math.abs(laneAt(result, pan, beat) - laneAt(s, pan, beat)) < 1e-12, 'seam at ' + beat);
  assert.equal(laneAt(result, pan, 2), 0.4);
  assert.equal(laneAt(result, pan, 4), -0.6);
  assert.deepEqual(result.automation!.find((l) => l.target === 'gain'), s.automation[1]);
});

test('a delayed movement stays held until its clock position rather than creating a ramp through the idle interval', () => {
  const s = fixture(), recorder = new MixCapture();
  recorder.start(s, 0, 'arrangement', { mode: 'write', addresses: [gain] });
  recorder.advance(8);
  recorder.edit(gainAt(s, 0.1), 8);
  recorder.finish(12);
  const result = applyMixTake(s, recorder.getSnapshot().take!);
  assert.equal(laneAt(result, gain, 7.99), 0.72);
  assert.equal(laneAt(result, gain, 8), 0.1);
  assert.equal(laneAt(result, gain, 11.99), 0.1);
});

test('all supported numeric track and global targets record in their native ranges', () => {
  const s = fixture();
  s.routing = { ...defaultRouting };
  const recorder = new MixCapture();
  recorder.start(s, 0, 'arrangement', { mode: 'latch' });
  let next = s;
  for (const target of mixTargets) {
    const control = mixControls[target];
    const value = control.min + 0.63 * (control.max - control.min);
    if (target === 'masterGain') next = { ...next, masterGain: value };
    else if (control.scope === 'global') next = { ...next, routing: { ...next.routing!, [target]: value } };
    else next = { ...next, tracks: next.tracks.map((track) => {
      if (target === 'gain' || target === 'pan') return { ...track, [target]: value };
      if (target === 'echoSend' || target === 'roomSend') return { ...track,
        route: { group: null, echo: track.route?.echo ?? 0, room: track.route?.room ?? 0,
          [target === 'echoSend' ? 'echo' : 'room']: value } };
      return { ...track, devices: { ...track.devices!, [target]: value } };
    }) };
  }
  assert.ok(sameMixStructure(s, next));
  recorder.edit(next, 2);
  recorder.finish(4);
  const result = applyMixTake(s, recorder.getSnapshot().take!);
  assert.equal(result.automation!.length, mixTargets.length);
  for (const lane of result.automation!) assert.equal(laneAt(result, lane, 3), mixBase(next, lane));
  assert.deepEqual(parseStudio(result), result);
});

test('selected-lane and structural edits fail atomically, leaving the captured preview and original untouched', () => {
  const s = fixture(), recorder = new MixCapture();
  recorder.start(s, 0, 'arrangement', { mode: 'write', addresses: [gain] });
  const before = recorder.getSnapshot();
  assert.throws(() => recorder.edit({ ...s, masterGain: 0.2 }, 1), /selected mixer lane/);
  assert.throws(() => recorder.edit({ ...s, tracks: [] }, 1), /song structure/);
  assert.throws(() => recorder.edit({ ...s, tracks: s.tracks.map((t) => ({ ...t, mute: true })) }, 1), /mutes/);
  assert.throws(() => recorder.edit(gainAt(s, Number.NaN), 1), /range/);
  assert.equal(recorder.getSnapshot(), before);
  assert.equal(s.tracks[0].gain, 0.72);
});

test('backward seek closes a pass at the last heard beat and never connects notes across the new position', () => {
  const s = fixture(), recorder = new MixCapture();
  recorder.start(s, 4, 'arrangement', { mode: 'latch' });
  recorder.edit(gainAt(s, 0.2), 5);
  recorder.advance(7);
  recorder.advance(2);
  assert.equal(recorder.getSnapshot().mode, 'review');
  assert.equal(recorder.getSnapshot().take!.end, 7);
  assert.equal(recorder.overrides(gain), false);
  assert.throws(() => recorder.edit(gainAt(s, 0.8), 2), /Start mixer capture/);
});

test('discard clears takeover and pending data without modifying the original project', () => {
  const s = fixture(), original = structuredClone(s), recorder = new MixCapture();
  recorder.start(s, 0, 'arrangement', { mode: 'latch' });
  recorder.edit(gainAt(s, 0.2), 1);
  recorder.discard();
  assert.equal(recorder.getSnapshot().mode, 'idle');
  assert.equal(recorder.source, undefined);
  assert.equal(recorder.overrides(gain), false);
  assert.deepEqual(s, original);
});

test('bounded simplification retains a curved gesture within one-thousandth of the full control range', () => {
  const raw: MixPoint[] = Array.from({ length: 2001 }, (_, i) => ({
    beat: i / 100, value: 0.5 + 0.4 * Math.sin(i / 91) + 0.04 * Math.sin(i / 7), curve: 'linear',
  }));
  const reduced = simplifyMixCapture(raw, 1);
  assert.ok(reduced.length < raw.length / 2);
  assert.deepEqual(reduced[0], raw[0]);
  assert.deepEqual(reduced.at(-1), raw.at(-1));
  for (const p of raw) assert.ok(Math.abs(mixValueAt(reduced, p.beat, 0) - p.value) <= MIX_CAPTURE_TOLERANCE + 1e-12);
});

test('a highly detailed take keeps a valid prefix rather than flattening the recorded shape to fit', () => {
  const s = fixture(), recorder = new MixCapture();
  recorder.start(s, 0, 'arrangement', { mode: 'write', addresses: [gain] });
  for (let i = 1; i < 700; i++) recorder.edit(gainAt(recorder.getSnapshot().preview!, i % 2), i / 100);
  recorder.finish(8);
  const state = recorder.getSnapshot();
  assert.equal(state.mode, 'review');
  assert.ok(state.take!.end < 8);
  assert.match(state.message!, /point limit/);
  assert.ok(state.take!.lanes[0].points.length < MIX_LIMITS.points);
  assert.doesNotThrow(() => applyMixTake(s, state.take!));
});

test('appending a Session performance aligns mixer gestures to the appended start and commits exactly one undo step', () => {
  const s = fixture(), recorder = new MixCapture();
  const history = new ArrangementHistory(s, emptyTimeline(120));
  recorder.start(s, 0.5, 'scene', { mode: 'latch' });
  recorder.edit(gainAt(s, 0.25), 2);
  recorder.finish(6);
  assert.equal(history.getSnapshot().past.length, 0);
  const start = arrangementEndBeat(s);
  const scene = appendSceneTake(s, {
    launches: [{ beat: 0, sceneId: s.scenes[0].id }],
    tempo: [{ beat: 0, bpm: 120 }], end: 6,
  }, 120);
  const result = applyMixTake(scene, recorder.getSnapshot().take!, start);
  assert.equal(laneAt(result, gain, start + 1), 0.72);
  assert.equal(laneAt(result, gain, start + 2), 0.25);
  assert.equal(laneAt(result, gain, start + 5.99), 0.25);
  assert.equal(laneAt(result, gain, start + 6), 0.72);
  history.setStudio(result);
  assert.equal(history.getSnapshot().past.length, 1);
  history.move('studio', 'undo', 120);
  assert.equal(history.getSnapshot().studio, s);
  history.move('studio', 'redo', 120);
  assert.deepEqual(history.getSnapshot().studio.automation, result.automation);
});

test('deleted tracks, invalid offsets and overfull destination lanes reject without partial writes', () => {
  const s = fixture(), recorder = new MixCapture();
  recorder.start(s, 1, 'arrangement', { mode: 'write', addresses: [gain] });
  recorder.edit(gainAt(s, 0.4), 2);
  recorder.finish(3);
  const take = recorder.getSnapshot().take!;
  assert.throws(() => applyMixTake({ ...s, tracks: [] }, take), /missing track/);
  assert.throws(() => applyMixTake(s, take, -1), /range/);
  const full = { ...s, automation: [{ ...gain, points: Array.from({ length: 512 }, (_, i) => ({
    beat: 100 + i, value: 0.5, curve: 'hold' as const,
  })) }] };
  const original = structuredClone(full);
  assert.throws(() => applyMixTake(full, take), /512/);
  assert.deepEqual(full, original);
});
