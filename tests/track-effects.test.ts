import assert from 'node:assert/strict';
import test from 'node:test';
import { newTrackEffect, motionValue, parseTrackEffects, type MotionEffect, type TrackEffect } from '../src/studio/trackEffects';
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
import { ArrangementClock } from '../src/studio/tempoClock';

test('effect chains retain order and bypass while rejecting ambiguous identity and unsafe numeric input', () => {
  const effects = ['filter', 'motion', 'saturation'].map(kind => newTrackEffect(kind as TrackEffect['kind']));
  effects[1].enabled = false;
  assert.deepEqual(parseTrackEffects(effects), effects);
  const chain = parseChannelSettings({ ...neutralChannel, effects });
  assert.deepEqual(chain.effects, effects);
  assert.equal(parseChannelSettings({ ...neutralChannel, effects: [] }).effects, undefined);
  assert.deepEqual(parseChannelSettings(neutralChannel), neutralChannel);
  for (const invalid of [null, {}, Array.from({ length: 9 }, () => newTrackEffect('filter')),
    [effects[0], effects[0]], [{ ...effects[0], id: '__proto__' }],
    [{ ...effects[0], enabled: 1 }], [{ ...effects[0], type: 'allpass' }],
    [{ ...effects[0], frequency: Infinity }], [{ ...effects[0], q: 0 }],
    [{ ...effects[1], beats: 3 }], [{ ...effects[1], rate: 0 }],
    [{ ...effects[1], depth: NaN }], [{ ...effects[1], phase: -1 }],
    [{ ...effects[2], drive: 37 }], [{ ...effects[2], mix: -0.01 }],
    [{ ...effects[2], output: 10 }], [{ ...effects[0], kind: 'script' }]])
    assert.throws(() => parseTrackEffects(invalid));
});

test('pan and tremolo stay bounded and recover musical phase through tempo ramps and seeks', () => {
  const initial = { ...newTrackEffect('motion'), beats: 2, depth: 1 } as MotionEffect;
  const clock = new ArrangementClock([{ beat: 0, bpm: 60, rampTo: 240 }, { beat: 16, bpm: 240 }]);
  for (const mode of ['pan', 'tremolo'] as const) for (const shape of ['sine', 'triangle'] as const) {
    const e = { ...initial, mode, shape };
    const extrema = mode === 'pan' ? [1, -1] : [1, 0];
    for (const [i, beat] of [0.5, 1.5].entries())
      assert(Math.abs(motionValue(e, beat, clock.secondsAt(beat)) - extrema[i]) < 1e-12);
    for (let beat = -1; beat < 20; beat += 0.017) {
      const value = motionValue(e, beat, clock.secondsAt(beat));
      assert(value >= (mode === 'pan' ? -1 : 0) && value <= 1);
      const seconds = clock.secondsAt(7.31) + (clock.secondsAt(beat) - clock.secondsAt(7.31));
      assert(Math.abs(value - motionValue(e, clock.beatAt(seconds), seconds)) < 1e-11);
    }
    const staticValue = mode === 'pan' ? 0 : 1;
    assert.equal(motionValue({ ...e, depth: 0 }, 1.231, 0.931), staticValue);
  }
  const free = { ...initial, sync: false, rate: 2 };
  assert(Math.abs(motionValue(free, 99, 0.125) - 1) < 1e-12);
  assert(Math.abs(motionValue({ ...free, phase: 180 }, 99, 0.125) + 1) < 1e-12);
});

test('effect chains are versioned, portable, and applied after a reusable pre-insert freeze', async () => {
  const studio = emptyStudio(), track = newTrack('synth', 'Motion', FACTORY_PRESETS[0]);
  track.clips[studio.scenes[0].id] = { kind: 'synth', phrase: emptyPhrase() };
  studio.tracks = [track];
  studio.arrangement = [{ id: 'a', sceneId: studio.scenes[0].id, repeats: 1 }];
  const effects = [newTrackEffect('saturation'), newTrackEffect('filter'), newTrackEffect('motion')];
  const revised = { ...track, devices: { ...neutralChannel, effects } };
  const wet = { ...studio, tracks: [revised] };
  assert.equal(freezeSourceKey(studio, track, 120), freezeSourceKey(wet, revised, 120));
  const project = makeProject('Effects', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings(), undefined, wet);
  assert.equal(project.version, 17);
  assert.deepEqual(parseProject(serializeProject(project)), project);
  const cropped = copyStudioSongTime(wet, 0, 2, 120);
  const passage = await exportPassage({ studio: cropped,
    timeline: copyTimelineSongTime(emptyTimeline(), wet, 0, 2, 120) });
  assert.deepEqual((await importPassage(passage)).studio.source.tracks[0].devices?.effects, effects);
});
