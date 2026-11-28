import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { unzipSync } from 'fflate';
import { encodeWav } from '../src/audio/wav';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyStudio, newTrack } from '../src/studio/model';
import { collectProjectAudio } from '../src/studio/freeze';
import { storeTimelineAudio } from '../src/timeline/assets';
import { addTimelineTake, emptyTimeline } from '../src/timeline/model';
import { importProjectPackage, exportProjectPackage } from '../src/timeline/package';

test('frozen-only projects carry their exact stereo float WAV; a Timeline take sharing it needs one ZIP member', async () => {
  const pcm = Float32Array.from({ length: 4410 * 2 }, (_, i) => 0.25 * Math.sin(i * 0.06));
  const wav = encodeWav([pcm.buffer], 44100, 'float32');
  const asset = await storeTimelineAudio(wav, 'Printed keys.wav');
  const patch = FACTORY_PRESETS[0],
    studio = emptyStudio();
  const track = newTrack('synth', 'Keys', patch);
  track.frozen = { asset, bpm: 120, sourceKey: 'a'.repeat(64) };
  studio.tracks = [track];
  for (const timeline of [emptyTimeline(), addTimelineTake(emptyTimeline(), null, asset, 0)]) {
    const project = makeProject(
      'Portable freeze',
      patch,
      emptyPhrase(),
      defaultMidiSettings(),
      undefined,
      studio,
      undefined,
      timeline,
    );
    assert.equal(collectProjectAudio(project).length, 1);
    const archive = await exportProjectPackage(project);
    const members = unzipSync(new Uint8Array(await archive.arrayBuffer()));
    const audio = Object.keys(members).filter((k) => k.startsWith('audio/'));
    assert.deepEqual(audio, ['audio/' + asset.id + '.wav']);
    assert.deepEqual(members[audio[0]], new Uint8Array(await wav.arrayBuffer()));
    const restored = await importProjectPackage(archive);
    assert.equal(restored.version, 11);
    assert.deepEqual(restored.studio.tracks[0].frozen, track.frozen);
    assert.equal(restored.timeline.assets.length, timeline.assets.length);
  }
});
