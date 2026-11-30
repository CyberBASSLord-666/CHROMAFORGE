import test from 'node:test';
import assert from 'node:assert/strict';
import { demoStudio, parseStudio } from '../src/studio/model';
import { defaultClipLaunch, defaultClipFollow } from '../src/studio/clipLaunch';
import {
  FREEZE_TAIL,
  freezeActive,
  freezeCurrent,
  freezeReason,
  freezeSourceKey,
  parseFrozenTrack,
} from '../src/studio/freeze';

test('Session launch preferences preserve a frozen Arrangement source signature through save and restore', () => {
  const studio = demoStudio(), track = studio.tracks[0], scene = studio.scenes[0].id;
  const key = freezeSourceKey(studio, track, 120);
  const edited = { ...track, clips: { ...track.clips, [scene]: { ...track.clips[scene],
    launch: { ...defaultClipLaunch, mode: 'gate' as const, quantize: 1 as const,
      legato: true, follow: { ...defaultClipFollow, probability: .3 } },
  } } };
  const song = { ...studio, tracks: [edited, ...studio.tracks.slice(1)] };
  assert.equal(freezeSourceKey(song, edited, 120), key);
  const restored = parseStudio(JSON.parse(JSON.stringify(song)));
  assert.equal(freezeSourceKey(restored, restored.tracks[0], 120), key);
});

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

test('freeze prep reuses a device-rate buffer, retains source frame positions across blocks and restores exact native PCM after a clock change', async () => {
  await import('fake-indexeddb/auto');
  const { encodeWav } = await import('../src/audio/wav');
  const { storeTimelineAudio } = await import('../src/timeline/assets');
  const { StudioPlayback } = await import('../src/studio/playback');
  const sourceRate = 44100, frames = 44507;
  const input = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    const angle = 2 * Math.PI * 7000 * i / sourceRate;
    input[i * 2] = Math.sin(angle) * .2;
    input[i * 2 + 1] = -input[i * 2];
  }
  const asset = await storeTimelineAudio(encodeWav([input.buffer], sourceRate, 'float32'), 'Clock test.wav');
  const studio = demoStudio(), track = studio.tracks[0];
  track.frozen = { asset, bpm: 120, sourceKey: freezeSourceKey(studio, track, 120) };
  let allocations = 0;
  const context = {
    sampleRate: 48000,
    createBuffer(channels: number, length: number, sampleRate: number) {
      allocations++;
      const pcm = Array.from({length: channels}, () => new Float32Array(length));
      return { sampleRate, length, duration: length / sampleRate,
        copyToChannel: (data: Float32Array, ch: number, start: number) => pcm[ch].set(data, start),
        getChannelData: (ch: number) => pcm[ch] };
    },
  };
  const player = new StudioPlayback({ mixContext: context, onPanic: () => () => {} } as never);
  try {
    const [first, second] = await Promise.all([player['loadFreeze'](track), player['loadFreeze'](track)]);
    assert.equal(first, second);
    assert.equal(allocations, 1);
    assert.equal(first.sampleRate, 48000);
    assert.equal(first.length, Math.round(frames * 48000 / sourceRate));
    assert.ok(Math.abs(first.duration - asset.duration) <= .5 / 48000);
    // Cross the 32768-frame preparation block and test signed stereo samples,
    // not just total energy. A restarted fractional phase produces a seam here.
    for (let i = 32600; i < 33000; i++) {
      const expected = .2 * Math.sin(2 * Math.PI * 7000 * i / 48000);
      assert.ok(Math.abs(first.getChannelData(0)[i] - expected) < .002);
      assert.equal(first.getChannelData(0)[i] + first.getChannelData(1)[i], 0);
    }
    context.sampleRate = sourceRate;
    const native = await player['loadFreeze'](track);
    assert.equal(allocations, 2);
    assert.equal(native.length, frames);
    for (let i = 0; i < frames; i++) {
      assert.equal(native.getChannelData(0)[i], input[i*2]);
      assert.equal(native.getChannelData(1)[i], input[i*2 + 1]);
    }
  } finally { player.dispose(); }
});
