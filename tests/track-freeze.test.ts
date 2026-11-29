import test from 'node:test';
import assert from 'node:assert/strict';
import { demoStudio, parseStudio } from '../src/studio/model';
import {
  FREEZE_TAIL,
  freezeActive,
  freezeCurrent,
  freezeReason,
  freezeSourceKey,
  parseFrozenTrack,
} from '../src/studio/freeze';

test('a freeze survives round trips and mixer edits and is bypassed after a source, tempo or arrangement change', () => {
  const studio = demoStudio(),
    track = studio.tracks[0];
  const frames = 44100 * (FREEZE_TAIL + 1);
  track.frozen = {
    bpm: 120,
    sourceKey: freezeSourceKey(studio, track, 120),
    asset: {
      id: 'a'.repeat(64),
      name: 'Cache.wav',
      channels: 2,
      sampleRate: 44100,
      duration: frames / 44100,
      frames,
      bytes: 58 + 8 * frames,
    },
  };
  assert.equal(freezeCurrent(studio, track, 120), true);
  const restored = parseStudio(JSON.parse(JSON.stringify(studio))),
    copy = restored.tracks[0];
  assert.equal(freezeCurrent(restored, copy, 120), true);
  assert.equal(freezeCurrent(restored, copy, 130), false);
  assert.equal(
    freezeCurrent(restored, { ...copy, mute: true, solo: true, gain: 0.1, pan: -0.7 }, 120),
    true,
  );
  assert.equal(
    freezeCurrent(restored, { ...copy, patch: { ...copy.patch, cutoff: 0.11 } }, 120),
    false,
  );
  assert.equal(freezeCurrent({ ...restored, arrangement: [] }, copy, 120), false);
  assert.throws(
    () => parseFrozenTrack({ ...track.frozen, asset: { ...track.frozen.asset, channels: 1 } }),
    /stereo/i,
  );
  assert.match(
    freezeReason(
      studio,
      { ...track, midiOut: { portId: 's', portName: 'Synth', channel: 1 } },
      120,
    ),
    /MIDI/,
  );
  assert.match(
    freezeReason(studio, { ...track, route: { group: 'b', echo: 0, room: 0 } }, 120),
    /direct/i,
  );
});

test('portable native track inserts retain their independent returns, bypass state and post-insert routing', () => {
  const studio = demoStudio(),
    track = studio.tracks[0];
  const frames = 44100;
  const frozen = {
    bpm: 120,
    sourceKey: freezeSourceKey(studio, track, 120),
    asset: {
      id: 'f'.repeat(64),
      name: 'Print.wav',
      channels: 2,
      sampleRate: 44100,
      frames,
      duration: 1,
      bytes: 58 + 8 * frames,
    },
    nativeInsert: {
      plugin: {
        id: 'p',
        name: 'Tape',
        kind: 'effect' as const,
        tail: 0,
        parameters: { level: 0.25 },
      },
      latencyFrames: 37,
      bypass: false,
    },
  };
  const routed = { ...track, route: { group: 'bus', echo: 0.1, room: 0 }, frozen };
  assert.deepEqual(parseFrozenTrack(frozen), frozen);
  assert.equal(freezeActive(studio, routed, 120), true);
  assert.equal(
    freezeActive(
      studio,
      { ...routed, frozen: { ...frozen, nativeInsert: { ...frozen.nativeInsert, bypass: true } } },
      120,
    ),
    false,
  );
  assert.throws(
    () =>
      parseFrozenTrack({ ...frozen, nativeInsert: { ...frozen.nativeInsert, latencyFrames: 0.1 } }),
    /native/,
  );
  assert.throws(
    () =>
      parseFrozenTrack({
        ...frozen,
        nativeInsert: {
          ...frozen.nativeInsert,
          plugin: { ...frozen.nativeInsert.plugin, kind: 'instrument' },
        },
      }),
    /native/,
  );
});
