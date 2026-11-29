import test from 'node:test';
import assert from 'node:assert/strict';
import { makeProject, FACTORY_PRESETS, parseProject, serializeProject } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio } from '../src/studio/model';
import { addTimelineTake, emptyTimeline } from '../src/timeline/model';

test('each v13 musical field survives portable JSON and plain older projects retain their earlier version', () => {
  const ordinary = makeProject('Version compatibility', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings());
  const previous = ordinary.version;
  assert.ok(previous < 13);

  const audio = addTimelineTake(emptyTimeline(120), null, {
    id: '1'.repeat(64), name: 'Reference.wav', channels: 1, sampleRate: 16000,
    frames: 32000, duration: 2, bytes: 64044,
  }, 0);
  audio.tracks[0].sections[0].volumeEnvelope = [
    {second: 0, gain: 0, curve: 'linear'},
    {second: 1, gain: 1, curve: 'hold'},
  ];
  const studio = emptyStudio();
  studio.automation = [{target:'masterGain', points:[
    {beat:0, value:0.1, curve:'linear'}, {beat:2, value:0.8, incomingValue:0.5, curve:'hold'},
  ]}];
  const cropped = { ...emptyStudio(), conductor: { meter: [], tempo: [], endBeat: 0 } };
  const cases = [
    {...ordinary, timeline:audio},
    {...ordinary, studio},
    {...ordinary, studio:cropped},
  ];
  for (const input of cases) {
    const project = parseProject(input);
    assert.equal(project.version,13);
    assert.deepEqual(parseProject(serializeProject(project)),project);
  }
  assert.equal(parseProject(serializeProject(ordinary)).version,previous);
  assert.throws(() => parseProject({...ordinary,version:15}),/Unsupported/);
});
