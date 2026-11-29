import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEVICE_EXAMPLES } from '../src/devices/program';
import { emptyPhrase } from '../src/loop/phrase';
import { DEFAULT_MPE, defaultMidiSettings } from '../src/midi/settings';
import { FACTORY_PRESETS, exportProject, makeProject, parseProject, serializeProject } from '../src/model';
import { emptyStudio, newTrack } from '../src/studio/model';
import { emptyTimeline, newTimelineTrack } from '../src/timeline/model';

test('a portable expressive workspace retains the range, curves, saved live device and every late track', () => {
  const patch = FACTORY_PRESETS[0];
  const graph = DEVICE_EXAMPLES.find(program => program.id === 'live-harmony') ?? DEVICE_EXAMPLES[3];
  const part = emptyPhrase();
  part.layers = [{ id: 'lead', events: [
    { beat: 0, event: { type: 'noteOn', source: 'zone', id: 'a', note: 69, velocity: 0.8 } },
    { beat: 0.25, event: { type: 'noteExpression', source: 'zone', id: 'a', note: 69, dimension: 'pitch', value: 3.5 } },
    { beat: 1, event: { type: 'noteOff', source: 'zone', id: 'a', note: 69 } },
  ] }];
  const midi = { ...defaultMidiSettings(), selectedId: 'keyboard', profiles: [
    { id: 'keyboard', name: 'Test controller', bindings: [], mpe: { ...DEFAULT_MPE, mode: 'lower' as const } },
  ] };
  const studio = { ...emptyStudio(), tracks: Array.from({length: 32}, (_,i) => newTrack('synth', 'Part '+(i+1), patch)) };
  const timeline = { ...emptyTimeline(), punch: {startBeat: 1.25, endBeat: 3.625},
    tracks: Array.from({length: 64}, (_,i) => newTimelineTrack('Input '+(i+1))) };
  const project = makeProject('Expression session', patch, part, midi, undefined, studio, undefined, timeline, [], [graph], graph.id);
  for (const write of [exportProject, serializeProject]) {
    const restored = parseProject(write(project));
    assert.equal(restored.version, 12);
    assert.deepEqual(restored, project);
    assert.equal(restored.studio.tracks.at(-1)?.name, 'Part 32');
    assert.equal(restored.timeline.tracks.at(-1)?.name, 'Input 64');
  }
  assert.throws(() => parseProject({ ...project, liveMidiDevice: 'unavailable' }), /missing/);
  assert.throws(() => parseProject({ ...project, midiDevices: [DEVICE_EXAMPLES[0]], liveMidiDevice: DEVICE_EXAMPLES[0].id }), /Live playing/);
});

test('an exclusive hardware MPE route alone requires a reader that understands the port reservation', () => {
  const patch = FACTORY_PRESETS[0];
  const ordinary = makeProject('Plain', patch, emptyPhrase(), defaultMidiSettings());
  assert.ok(ordinary.version < 12);
  const track = newTrack('synth', 'Hardware', patch);
  track.midiOut = { portId: 'receiver', portName: 'Expressive synth', channel: 1, mpe: true };
  const routed = parseProject({ ...ordinary, studio: { ...emptyStudio(), tracks: [track] } });
  assert.equal(routed.version, 12);
  assert.deepEqual(parseProject(exportProject(routed)).studio.tracks[0].midiOut, track.midiOut);
});
