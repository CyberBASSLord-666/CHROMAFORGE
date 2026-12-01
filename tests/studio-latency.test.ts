import test from 'node:test';
import assert from 'node:assert/strict';
import { planStudioLatency } from '../src/studio/latency';
import { emptyStudio, newTrack } from '../src/studio/model';
import { FACTORY_PRESETS } from '../src/model/presets';
import { neutralChannel } from '../src/studio/channelSettings';
import { defaultRouting } from '../src/studio/routing';
import { newTrackEffect } from '../src/studio/trackEffects';
import { emptyPhrase } from '../src/loop/phrase';
import { StudioPlayback } from '../src/studio/playback';
import { freezeSourceKey, freezeBufferKey } from '../src/studio/freeze';
import { defaultClipLaunch } from '../src/studio/clipLaunch';

const calibration = { sampleRate: 48000, oversampling: 31, compressor: 288 };
function song() {
  const studio = emptyStudio(), track = newTrack('synth', 'Lead', FACTORY_PRESETS[0]);
  track.id = 'lead'; track.clips['scene-1'] = { kind: 'synth', phrase: { ...emptyPhrase(), layers: [{ id: 'part', events: [
    { beat: 0, event: { type: 'noteOn', source: 'keys', id: 'note', note: 60, velocity: .7 } },
    { beat: 6, event: { type: 'noteOff', source: 'keys', id: 'note', note: 60 } },
  ] }] } };
  studio.tracks = [track]; studio.arrangement = [{ id: 'one', sceneId: 'scene-1', repeats: 1 }];
  return studio;
}
test('two-stage plan sums track maximum and bus maximum while excluding musical delay and reverb', () => {
  const studio = song(), original = planStudioLatency(studio, calibration);
  assert.equal(original.totalFrames, 0);
  const saturation = newTrackEffect('saturation'), delay = newTrackEffect('delay'), room = newTrackEffect('reverb');
  studio.tracks[0].devices = { ...neutralChannel, effects: [saturation, delay, room] };
  studio.tracks.push({ ...newTrack('synth', 'Slow', FACTORY_PRESETS[0]), id: 'slow', mute: true,
    devices: { ...neutralChannel, compressor: true } });
  studio.routing = { ...defaultRouting, echoDevices: { ...neutralChannel, effects: [saturation] },
    groups: [{ id: 'group', name: 'Group', gain: 1, mute: false, devices: { ...neutralChannel, compressor: true, effects: [saturation] } }] };
  const plan = planStudioLatency(studio, calibration);
  assert.deepEqual(plan.tracks, { lead: 31, slow: 288 });
  assert.equal(plan.trackFrames, 288);
  assert.equal(plan.busFrames, 319);
  assert.equal(plan.totalFrames, 607);
  assert.equal(planStudioLatency({ ...studio, tracks: studio.tracks.map(track => ({ ...track, mute: !track.mute, solo: true })) }, calibration).signature, plan.signature);
  assert.equal(planStudioLatency({ ...studio, tracks: [...studio.tracks].reverse() }, calibration).signature, plan.signature);
  const parameter = { ...studio, tracks: studio.tracks.map((track, index) => index ? track : { ...track,
    devices: { ...track.devices!, effects: [{ ...saturation, drive: 12 }, delay, room] } }) };
  assert.equal(planStudioLatency(parameter, calibration).signature, plan.signature);
  assert.notEqual(planStudioLatency({ ...studio, tracks: studio.tracks.map((track, index) => index ? track :
    { ...track, devices: { ...track.devices!, enabled: false } }) }, calibration).signature, plan.signature);
});

test('latency changes stop at one audible beat and retain Scene/Mixer takes for review', async () => {
  let now = 0;
  const stem = { peak: () => 0, setTempo() {}, setPatch() {}, forget() {}, dispose() {}, mix() {}, event() {}, cut() {} };
  const player = new StudioPlayback({ state: 'running', get now() { return now; }, async start() {},
    onPanic: () => () => {}, createMixStem: () => stem } as never);
  const studio = song();
  player['effectCalibration'] = calibration;
  player.setSession(studio); player.setTempo(120);
  try {
    player.armSceneCapture(); await player.launchScene('scene-1');
    now = .24; player['tick']();
    player.startMixCapture({ mode: 'latch' });
    player.previewCapturedMix({ ...studio, tracks: studio.tracks.map(track => ({ ...track, gain: .2 })) });
    now = .44; player['tick']();
    const beat = player.getSnapshot().songBeat;
    player.setSession({ ...studio, tracks: studio.tracks.map(track => ({ ...track,
      devices: { ...neutralChannel, compressor: true } })) });
    assert.equal(player.getSnapshot().mode, 'stopped');
    assert.match(player.getSnapshot().error ?? '', /Insert latency changed/);
    assert.equal(player.sceneCapture.getSnapshot().mode, 'review');
    assert.equal(player.mixCapture.getSnapshot().mode, 'review');
    assert.equal(player.sceneCapture.getSnapshot().take!.end, beat);
    assert.equal(player.mixCapture.getSnapshot().take!.end, beat);
    assert.equal(player.nativeRackPosition().timeAtBeat(2), player.nativeRackPosition().trackTimeAtBeat('lead', 2));
  } finally { player.dispose(); }
});

test('frozen pad Arrangement to held Repeat restarts once with the raw pad clock and no old queued actions', async () => {
  let now = 0, hits = 0, frozenStarts = 0, retired = 0;
  const studio = emptyStudio(), track = { ...newTrack('drums', 'Kit', FACTORY_PRESETS[0]), id: 'kit' };
  studio.assets = [{ id: 'sample', name: 'Sample.wav', mime: 'audio/wav', data: 'AAAA' }];
  track.drumRack = [{ note: 36, assetId: 'sample', gain: 1, devices: { ...neutralChannel, compressor: true } }];
  track.clips['scene-1'] = { kind: 'drums', beats: 8, hits: [{ beat: 0, note: 36, velocity: 100 }],
    launch: { ...defaultClipLaunch, mode: 'repeat', quantize: 1 } };
  studio.tracks = [track]; studio.arrangement = [{ id: 'one', sceneId: 'scene-1', repeats: 1 }];
  track.frozen = { bpm: 120, sourceKey: freezeSourceKey(studio, track, 120), sourceChannels: 2,
    asset: { id: 'f'.repeat(64), name: 'Frozen.wav', channels: 2, sampleRate: 44100, frames: 176400,
      duration: 4, bytes: 176400 * 8 + 58 } };
  const buffer = { numberOfChannels: 2, duration: 4, sampleRate: 48000, length: 192000 };
  const stem = () => ({ peak: () => 0, setTempo() {}, setPatch() {}, forget() {}, mix() {}, event() {}, cut() {},
    dispose() { retired++; }, playFrozen() { frozenStarts++; }, stopFrozen() {},
    percussion() { hits++; return {}; } });
  const player = new StudioPlayback({ state: 'running', get now() { return now; }, async start() {},
    onPanic: () => () => {}, createMixStem: stem } as never);
  player['effectCalibration'] = calibration;
  player.setSession(studio); player.setTempo(120);
  const frozen = planStudioLatency(studio, calibration, undefined, new Set(['kit'])), raw = planStudioLatency(studio, calibration);
  assert.equal(frozen.pads.kit, 0); assert.equal(raw.pads.kit, 288);
  player['cached'].set('sample', { data: 'AAAA', buffer: buffer as AudioBuffer });
  player['preparedFrozen'].set(freezeBufferKey(track.frozen), buffer as AudioBuffer);
  player['kit'] = { sample: () => buffer } as never;
  // Asset decoding is covered independently. Keep this regression focused on
  // the real transport boundary and its already prepared source/cache plans.
  player['ready'] = async (_scenes, _track, fromBeat) => {
    player['preparedLatencyIncludesTimeline'] = fromBeat !== undefined;
    player['preparedLatency'] = fromBeat !== undefined ? frozen : raw;
  };
  try {
    await player.playArrangement();
    assert.equal(frozenStarts, 1); assert.equal(hits, 0);
    now = .24; player['tick'](); player.startMixCapture({ mode: 'latch' });
    player.previewCapturedMix({ ...studio, tracks: [{ ...track, gain: .3 }] });
    now = .44; player['tick'](); const stoppedBeat = player.getSnapshot().songBeat;
    player['queued'] = [{ kind: 'scene', sceneId: 'scene-1', at: 4 }]; player['queuedAt'] = 4;
    player['heldRepeats'].set('old-track', { sceneId: 'scene-1', interval: 1, nextAt: 4, groups: [] });
    await player.launchClip('kit', 'scene-1');
    assert.equal(hits, 1); assert.ok(retired >= 1);
    assert.equal(player.getSnapshot().mode, 'scene');
    assert.match(player.getSnapshot().error ?? '', /source timing changed/);
    assert.equal(player['queued'].length, 0);
    assert.deepEqual([...player['heldRepeats'].keys()], ['kit']);
    assert.equal(player['history'].length, 1);
    assert.equal(player.mixCapture.getSnapshot().mode, 'review');
    assert.equal(player.mixCapture.getSnapshot().take!.end, stoppedBeat);
    const clock = player.nativeRackPosition();
    assert.ok(Math.abs(clock.timeAtBeat(0) - (now + .04)) < 1e-12);
    assert.ok(Math.abs(clock.trackTimeAtBeat('kit', 0) - clock.timeAtBeat(0) - 288 / 48000) < 1e-12);
  } finally { player.dispose(); }
});
