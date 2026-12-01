import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultRouting, parseRouting } from '../src/studio/routing';
import { neutralChannel } from '../src/studio/channelSettings';
import { newTrackEffect } from '../src/studio/trackEffects';
import { emptyStudio, newTrack } from '../src/studio/model';
import { FACTORY_PRESETS } from '../src/model';
import { freezeSourceKey } from '../src/studio/freeze';

test('legacy routing remains byte-equivalent without optional bus strips', () => {
  const legacy = { ...defaultRouting, groups: [{ id: 'drums', name: 'Drums', gain: 0.7, mute: false },
    { id: 'bass', duck: { key: 'drums', threshold: -24, ratio: 4, attack: 6, release: 140 },
      name: 'Bass', gain: 1, mute: false }] };
  assert.equal(JSON.stringify(parseRouting(legacy)), JSON.stringify(legacy));
  assert.deepEqual(parseRouting(defaultRouting), defaultRouting);
});

test('group and return strips round-trip nested graphs without changing sidechain keys', () => {
  const rack = newTrackEffect('rack'); rack.chains[1].effects = [newTrackEffect('compressor')];
  const routing = { ...defaultRouting,
    echoDevices: { ...neutralChannel, effects: [newTrackEffect('filter')] },
    roomDevices: { ...neutralChannel, effects: [newTrackEffect('gate')] },
    groups: [{ id: 'a', name: 'A', gain: 0.5, mute: false, devices: { ...neutralChannel, effects: [rack] } },
      { id: 'b', name: 'B', gain: 1, mute: false, duck: { key: 'a', threshold: -18, ratio: 2, attack: 10, release: 120 } }],
  };
  const parsed = parseRouting(JSON.parse(JSON.stringify(routing)));
  assert.deepEqual(parsed, routing);
  assert.equal(parsed.groups[1].duck?.key, 'a');
  assert.throws(() => parseRouting({ ...routing, roomDevices: { ...routing.roomDevices, width: Infinity } }));
  assert.throws(() => parseRouting({ ...routing, groups: [{ ...routing.groups[0], devices: null }] }));
});

test('post-source bus processing does not invalidate the source freeze identity', () => {
  const studio = emptyStudio(), track = newTrack('synth', 'Part', FACTORY_PRESETS[0]);
  studio.tracks = [track];
  const before = freezeSourceKey(studio, track, 120);
  const changed = { ...studio, routing: { ...defaultRouting,
    groups: [{ id: 'color', name: 'Color', gain: 0.5, mute: false, devices: { ...neutralChannel, effects: [newTrackEffect('reverb')] } }],
    echoDevices: { ...neutralChannel, effects: [newTrackEffect('chorus')] } } };
  assert.equal(freezeSourceKey(changed, track, 120), before);
});
