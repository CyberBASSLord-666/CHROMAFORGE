import assert from 'node:assert/strict';
import test from 'node:test';
import {
  eqResponse,
  EQ_TYPES,
  initialBand,
  parametricQ,
  parseEqBands,
  type EqBand,
} from '../src/studio/parametricEq';
import { neutralChannel, parseChannelSettings } from '../src/studio/channelSettings';
import { FACTORY_PRESETS, makeProject, parseProject, serializeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { freezeSourceKey } from '../src/studio/freeze';
import { copyStudioSongTime } from '../src/studio/songTimeClipboard';
import { copyTimelineSongTime } from '../src/timeline/songTime';
import { emptyTimeline } from '../src/timeline/model';
import { exportPassage, importPassage } from '../src/studio/portablePassage';

test('all filter responses use conventional Q, sum their serial response and bypass exactly', () => {
  const center = 1337,
    rate = 48000;
  for (const type of Object.keys(EQ_TYPES) as (keyof typeof EQ_TYPES)[]) {
    const band = { ...initialBand, type, frequency: center, q: Math.SQRT1_2, gain: 9 };
    const values = eqResponse([band], [24, center, 19700], rate);
    assert(values.every(Number.isFinite));
    assert.deepEqual(
      eqResponse([{ ...band, enabled: false }], [24, center, 19700], rate),
      [0, 0, 0],
    );
    switch (type) {
      case 'peaking':
        assert(Math.abs(values[1] - 9) < 1e-8);
        break;
      case 'notch':
        assert(values[1] < -160);
        break;
      case 'highpass':
        assert(values[0] < -55 && Math.abs(values[1] + 3.0103) < 0.0001);
        break;
      case 'lowpass':
        assert(values[2] < -45 && Math.abs(values[1] + 3.0103) < 0.0001);
        break;
      case 'bandpass':
        assert(Math.abs(values[1]) < 1e-8 && values[0] < -25 && values[2] < -20);
        break;
      case 'lowshelf':
        assert(Math.abs(values[0] - 9) < 0.001 && Math.abs(values[2]) < 0.01);
        break;
      case 'highshelf':
        assert(Math.abs(values[2] - 9) < 0.01 && Math.abs(values[0]) < 0.001);
        break;
    }
  }
  assert.equal(parametricQ('peaking', 2), 2);
  assert(Math.abs(parametricQ('lowpass', Math.SQRT1_2) + 3.0103) < 0.0001);
  const stack = Array.from({ length: 8 }, (_, i) => ({
    ...initialBand,
    frequency: center,
    gain: i % 2 ? -3 : 5,
  }));
  assert(Math.abs(eqResponse(stack, [center], rate)[0] - 8) < 1e-7);
  assert.deepEqual(parseEqBands(stack), stack);
  for (const value of [
    [...stack, initialBand],
    [{ ...initialBand, type: 'convolver' }],
    [{ ...initialBand, q: 0 }],
    [{ ...initialBand, gain: Infinity }],
    [{ ...initialBand, frequency: 0 }],
    [{ ...initialBand, enabled: 'true' }],
  ])
    assert.throws(() => parseEqBands(value));
});

test('eight-band settings survive projects and passages and remain editable after a pre-insert freeze', async () => {
  const studio = emptyStudio(),
    t = newTrack('synth', 'Moving color', FACTORY_PRESETS[0]),
    sc = studio.scenes[0];
  t.clips[sc.id] = { kind: 'synth', phrase: emptyPhrase() };
  studio.tracks = [t];
  studio.arrangement = [{ id: 'a', sceneId: sc.id, repeats: 1 }];
  const project = (s: typeof studio) =>
    makeProject(
      'Equalized',
      FACTORY_PRESETS[0],
      emptyPhrase(),
      defaultMidiSettings(),
      undefined,
      s,
    );
  const before = project(studio);
  assert(before.version < 16);
  const key = freezeSourceKey(studio, t, 120);
  const bands: EqBand[] = Array.from({ length: 8 }, (_, i) => ({
    ...initialBand,
    frequency: 40 * 2 ** i,
    gain: i - 4,
    enabled: i !== 2,
  }));
  const revised = { ...t, devices: parseChannelSettings({ ...neutralChannel, parametric: bands }) };
  const wet = { ...studio, tracks: [revised] };
  assert.equal(freezeSourceKey(wet, revised, 120), key); // The cache is pre-insert. Monitor and export apply the EQ once.
  const p = project(wet);
  assert.equal(p.version, 16);
  assert.deepEqual(parseProject(serializeProject(p)), p);
  const flat = parseChannelSettings({ ...neutralChannel, parametric: [] });
  assert.equal(flat.parametric, undefined);
  assert(project({ ...wet, tracks: [{ ...revised, devices: flat }] }).version < 16);
  const cropped = copyStudioSongTime(wet, 0, 1, 120);
  const passage = await exportPassage({
    studio: cropped,
    timeline: copyTimelineSongTime(emptyTimeline(), wet, 0, 1, 120),
  });
  assert.deepEqual(
    (await importPassage(passage)).studio.source.tracks[0].devices?.parametric,
    bands,
  );
});
