import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeBank, readBank } from '../src/design/presetBank';
import { instrumentFile, readInstrumentFile } from '../src/design/instrumentFiles';
import { newNode, parseMidiDevice } from '../src/devices/program';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { FACTORY_PRESETS, makeProject, parseProject, serializeProject } from '../src/model';
import {
  applyUserInstrument,
  parseUserInstrument,
  type UserZone,
} from '../src/model/userInstrument';
import { emptyStudio, newTrack } from '../src/studio/model';
import { addTimelineTake, emptyTimeline } from '../src/timeline/model';

const ordinary = () =>
  makeProject('Version probe', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings());
const original = {
  id: 'tone',
  name: 'Source',
  rate: 8000,
  frames: 16,
  pcm: Buffer.alloc(32, 15).toString('base64'),
};
const baseZone: UserZone = {
  root: 60,
  lowKey: 0,
  highKey: 127,
  lowVelocity: 1,
  highVelocity: 127,
  sampleIds: [original.id],
};
function source(overrides: Partial<UserZone> = {}) {
  return parseUserInstrument({
    name: 'Probe',
    samples: [original],
    zones: [{ ...baseZone, ...overrides }],
  });
}
function patch(overrides: Partial<UserZone> = {}) {
  return applyUserInstrument({ ...FACTORY_PRESETS[0], id: 'user-probe' }, source(overrides));
}
function check(project: ReturnType<typeof ordinary>, expected: number) {
  const normalized = parseProject(project);
  assert.equal(normalized.version, expected);
  const wire = serializeProject(normalized);
  assert.equal(JSON.parse(wire).version, expected);
  assert.deepEqual(parseProject(wire), normalized);
  assert.equal(serializeProject(parseProject(wire)), wire);
  return normalized;
}
test('each sampler extension gates keyboard, Studio track, pooled presets and native instrument exchange independently', async () => {
  const cases: [Partial<UserZone>, boolean][] = [
    [{}, false],
    [{ layer: 1, start: 0.125, end: 0.875, loop: true, loopStart: 0.125, loopEnd: 0.875 }, false],
    [{ layer: 2 }, true],
    [{ loop: true, loopStart: 0.125 }, true],
    [{ loop: true, loopEnd: 0.75 }, true],
    [{ loop: true, loopMode: 'continuous' }, true],
  ];
  for (const [config, extended] of cases) {
    const sound = patch(config),
      sourceBank = sound.userInstrument!;
    const raw = ordinary();
    check({ ...raw, patch: sound }, extended ? 16 : 11);
    const studio = emptyStudio();
    studio.tracks = [newTrack('synth', 'Track source', sound)];
    check({ ...raw, studio }, extended ? 16 : 11);
    const shared = check({ ...raw, patch: sound, studio }, extended ? 16 : 11);
    assert.equal(JSON.parse(serializeProject(shared)).sampleInstruments.length, 1);
    const preset = await encodeBank([sound]);
    assert.equal(JSON.parse(await preset.text()).version, extended ? 3 : 2);
    assert.deepEqual((await readBank(preset))[0].userInstrument, sourceBank);
    const standalone = instrumentFile(sourceBank);
    assert.equal(JSON.parse(await standalone.text()).version, extended ? 2 : 1);
    assert.deepEqual(await readInstrumentFile(standalone), sourceBank);
  }
  const plain = await encodeBank([{ ...FACTORY_PRESETS[0], id: 'user-ordinary' }]);
  assert.equal(JSON.parse(await plain.text()).version, 1);
  const unsupported = new Blob([
    JSON.stringify({ format: 'chromaforge.sample-instrument', version: 3, instrument: source() }),
  ]);
  await assert.rejects(() => readInstrumentFile(unsupported), /supported/);
});

test('each new MIDI processor and mixer feature sets v16 while legacy equivalents keep their original gates', () => {
  const project = ordinary();
  for (const kind of ['chord', 'random', 'scale', 'transpose'] as const) {
    const device = parseMidiDevice({
      format: 'chromaforge.midi-device',
      version: 1,
      id: 'music',
      name: 'Music',
      nodes: [newNode(kind, 'one', 'phrase')],
      output: 'one',
    });
    check(
      { ...project, midiDevices: [device], liveMidiDevice: device.id },
      kind === 'transpose' ? 12 : 16,
    );
  }
  const studio = emptyStudio();
  studio.automation = [
    { target: 'masterGain', points: [{ beat: 0, value: 0.5, curve: 'linear' }] },
  ];
  const old = parseProject({ ...project, studio }).version;
  assert.ok(old < 16);
  check({ ...project, studio }, old);
  studio.automation[0].points[0].curve = 'exponential';
  check({ ...project, studio }, 16);
  studio.automation = [{ target: 'feedback', points: [{ beat: 0, value: 0.5, curve: 'hold' }] }];
  check({ ...project, studio }, 16);
  const timeline = addTimelineTake(
    emptyTimeline(120),
    null,
    {
      id: 'f'.repeat(64),
      name: 'Part',
      bytes: 32044,
      channels: 1,
      sampleRate: 16000,
      frames: 16000,
      duration: 1,
    },
    0,
  );
  timeline.tracks[0].sections[0].panEnvelope = [{ second: 0, pan: -0.5, curve: 'hold' }];
  check({ ...project, timeline }, 16);
  const all = check({ ...project, patch: patch({ layer: 2 }), studio, timeline }, 16);
  assert.equal(all.studio.automation![0].target, 'feedback');
  assert.equal(all.timeline.tracks[0].sections[0].panEnvelope![0].pan, -0.5);
  assert.equal(all.patch.userInstrument!.zones[0].layer, 2);
});
test('one portable document can restore all v16 branches without duplicating a source bank', () => {
  const project = ordinary();
  const sound = patch({
    layer: 2,
    loop: true,
    loopStart: 0.25,
    loopEnd: 0.75,
    loopMode: 'continuous',
  });
  const studio = emptyStudio();
  const keys = newTrack('synth', 'Layered keys', sound);
  const drums = newTrack('drums', 'Kit', FACTORY_PRESETS[0]);
  studio.assets = [{ id: 'wood', name: 'Wood.wav', mime: 'audio/wav', data: 'YWJj' }];
  drums.drumRack = [
    {
      note: 36,
      assetId: 'wood',
      gain: 0.9,
      pan: 0.3,
      filter: { enabled: false, cutoff: 3500, resonance: 2 },
    },
  ];
  studio.tracks = [keys, drums];
  studio.automation = [
    {
      target: 'echoSend',
      trackId: keys.id,
      points: [{ beat: 0, value: 0.7, curve: 'exponential' }],
    },
  ];
  const device = parseMidiDevice({
    format: 'chromaforge.midi-device',
    version: 1,
    id: 'map',
    name: 'Phrase harmony',
    nodes: [
      newNode('scale', 'scale', 'phrase'),
      newNode('random', 'pitch', 'scale'),
      newNode('chord', 'chord', 'pitch'),
    ],
    output: 'chord',
  });
  const timeline = addTimelineTake(
    emptyTimeline(120),
    null,
    {
      id: 'f'.repeat(64),
      name: 'Audio',
      bytes: 32044,
      channels: 1,
      sampleRate: 16000,
      frames: 16000,
      duration: 1,
    },
    0,
  );
  timeline.tracks[0].sections[0].panEnvelope = [
    { second: 0, pan: -1, curve: 'linear' },
    { second: 1, pan: 1, curve: 'hold' },
  ];
  const all = check({ ...project, patch: sound, studio, timeline, midiDevices: [device] }, 16);
  assert.deepEqual(all.studio.tracks[1].drumRack, drums.drumRack);
  assert.deepEqual(all.studio.automation, studio.automation);
  assert.deepEqual(all.midiDevices, [device]);
  assert.deepEqual(all.timeline, timeline);
  assert.deepEqual(all.studio.tracks[0].patch.userInstrument, sound.userInstrument);
  assert.equal(JSON.parse(serializeProject(all)).sampleInstruments.length, 1);
});

test('individual pad pan and filter require v16 even when the filter is parked or the track muted', () => {
  const project = ordinary(),
    studio = emptyStudio();
  studio.assets = [{ id: 'wood', name: 'Wood.wav', mime: 'audio/wav', data: 'YWJj' }];
  const track = newTrack('drums', 'Drum rack', FACTORY_PRESETS[0]);
  track.mute = true;
  studio.tracks = [track];
  const base = { note: 36, gain: 0.8, assetId: 'wood' };
  for (const settings of [
    {},
    { pan: 0 },
    { pan: -0.7 },
    { filter: { enabled: false, cutoff: 1500, resonance: 3 } },
    { filter: { enabled: true, cutoff: 1800, resonance: 5 } },
  ]) {
    track.drumRack = [{ ...base, ...settings }];
    const extended = ('pan' in settings && !!settings.pan) || 'filter' in settings;
    const actual = check({ ...project, studio }, extended ? 16 : 12).studio.tracks[0].drumRack![0];
    assert.deepEqual(actual, extended ? { ...base, ...settings } : base);
  }
});
