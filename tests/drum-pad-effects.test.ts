import test from 'node:test';
import assert from 'node:assert/strict';
import { FACTORY_PRESETS } from '../src/model';
import { drumRackEffectCount, parseDrumRack, setDrumPad, type DrumPad } from '../src/studio/drumRack';
import { neutralChannel } from '../src/studio/channelSettings';
import { newTrackEffect } from '../src/studio/trackEffects';
import { emptyStudio, newTrack, parseStudio } from '../src/studio/model';
import { freezeSourceKey } from '../src/studio/freeze';
import { drumRackLatencyFrames } from '../src/audio/effectLatency';

const asset = { id: 'pad-source', name: 'Pad.wav', mime: 'audio/wav', data: 'YWJj' };
const base: DrumPad = { note: 36, assetId: asset.id, gain: 1, transpose: -3, choke: 2 };
const assets = new Set([asset.id]);
const calibration = { sampleRate: 48000, oversampling: 192, compressor: 288 };

test('pad strips preserve the old document shape and round-trip full nested effects', () => {
  assert.equal(JSON.stringify(parseDrumRack([base], assets)), JSON.stringify([base]));
  const rack = newTrackEffect('rack'); rack.chains[0].effects = [newTrackEffect('delay'), newTrackEffect('compressor')];
  const pad = { ...base, devices: { ...neutralChannel, effects: [rack] } };
  assert.deepEqual(parseDrumRack(JSON.parse(JSON.stringify([pad])), assets), [pad]);
  assert.throws(() => parseDrumRack([{ ...pad, devices: { ...pad.devices, width: Infinity } }], assets), /width/);
  const duplicate = structuredClone(pad); duplicate.devices.effects[0].chains[0].effects.push(rack.chains[0].effects[0]);
  assert.throws(() => parseDrumRack([duplicate], assets), /unique/);
});

test('one rack shares exactly 64 stored pad-effect slots, including bypassed and nested devices', () => {
  const pads: DrumPad[] = Array.from({ length: 16 }, (_, note) => ({ ...base, note,
    devices: { ...neutralChannel, enabled: false, effects: Array.from({ length: 4 }, () => ({ ...newTrackEffect('filter'), enabled: false })) } }));
  assert.equal(drumRackEffectCount(pads), 64);
  assert.equal(parseDrumRack(pads, assets).length, 16);
  assert.equal(drumRackLatencyFrames(pads, calibration), 0);
  pads[0].devices!.effects!.push(newTrackEffect('filter'));
  assert.throws(() => parseDrumRack(pads, assets), /64 effect devices across all pads/);
  assert.throws(() => drumRackLatencyFrames(pads, calibration), /64 stored effect devices/);
  const rack = newTrackEffect('rack'); rack.chains[0].effects = [newTrackEffect('rack'), newTrackEffect('filter')];
  assert.equal(drumRackEffectCount([{ ...base, devices: { ...neutralChannel, effects: [rack] } }]), 3);
});

test('pad latency includes unstruck configured pads and bypass while edits invalidate pre-track freeze', () => {
  const settings = { ...neutralChannel, compressor: true, effects: [newTrackEffect('saturation')] };
  const pads = [{ ...base }, { ...base, note: 38, devices: settings }];
  assert.equal(drumRackLatencyFrames(pads, calibration), 480);
  assert.equal(drumRackLatencyFrames([{ ...pads[1], devices: { ...settings, enabled: false } }], calibration), 0);
  const studio = emptyStudio(), track = newTrack('drums', 'Pads', FACTORY_PRESETS[0]); studio.tracks = [track];
  const plain = setDrumPad(studio, track.id, base.note, base, asset);
  const processed = setDrumPad(plain, track.id, base.note, { ...base, devices: settings });
  const signature = (state: typeof studio) => freezeSourceKey(state, state.tracks[0], 120);
  assert.notEqual(signature(plain), signature(processed));
  assert.equal(signature(processed), signature(parseStudio(JSON.parse(JSON.stringify(processed)))));
  const cleared = setDrumPad(processed, track.id, base.note, base);
  assert.equal(signature(plain), signature(cleared));
});
