import test from 'node:test';
import assert from 'node:assert/strict';
import { demoStudio, parseStudio } from '../src/studio/model';
import {
  FREEZE_TAIL,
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
