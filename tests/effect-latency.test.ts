import test from 'node:test';
import assert from 'node:assert/strict';
import { channelSettingsLatencyFrames, trackEffectsLatencyFrames } from '../src/audio/effectLatency';
import { neutralChannel } from '../src/studio/channelSettings';
import { newTrackEffect } from '../src/studio/trackEffects';

const calibration = { sampleRate: 48000, oversampling: 192, compressor: 288 };

test('latency estimator mirrors serial devices, parallel rack maxima and bypass', () => {
  const rack = newTrackEffect('rack'), nested = newTrackEffect('rack');
  rack.chains[0].effects = [newTrackEffect('saturation')];
  nested.chains[0].effects = [newTrackEffect('saturation'), newTrackEffect('saturation')];
  nested.chains[1].effects = [newTrackEffect('delay'), newTrackEffect('reverb'), newTrackEffect('compressor'), newTrackEffect('gate')];
  rack.chains[1].effects = [nested];
  const effects = [newTrackEffect('saturation'), rack];
  assert.equal(trackEffectsLatencyFrames(effects, calibration), 576);
  rack.chains[1].enabled = false;
  assert.equal(trackEffectsLatencyFrames(effects, calibration), 576, 'muted branches remain built and aligned');
  nested.enabled = false;
  assert.equal(trackEffectsLatencyFrames(effects, calibration), 384);
  rack.enabled = false;
  assert.equal(trackEffectsLatencyFrames(effects, calibration), 192);
  assert.equal(channelSettingsLatencyFrames({ ...neutralChannel, compressor: true, ratio: 1, effects }, calibration), 480);
  assert.equal(channelSettingsLatencyFrames({ ...neutralChannel, enabled: false, compressor: true, effects }, calibration), 0);
  assert.equal(channelSettingsLatencyFrames(undefined, calibration), 0);
});

test('latency estimator rejects invalid calibration and bounds unparsed cyclic graphs', () => {
  for (const oversampling of [NaN, Infinity, -1, 0.5, 100000])
    assert.throws(() => trackEffectsLatencyFrames([], { ...calibration, oversampling }), /latency/);
  assert.throws(() => trackEffectsLatencyFrames([], { ...calibration, sampleRate: 0 }), /sample rate/);
  const rack = newTrackEffect('rack'); rack.chains[0].effects = [rack];
  assert.throws(() => trackEffectsLatencyFrames([rack], calibration), /depth/);
  assert.throws(() => trackEffectsLatencyFrames(Array.from({ length: 9 }, () => newTrackEffect('filter')), calibration), /serial chain/);
});
