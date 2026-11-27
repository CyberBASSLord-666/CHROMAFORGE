import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CONTROL_TARGETS,
  defaultControllerSettings,
  type ControlTarget,
  FACTORY_PRESETS,
  ORIGINAL_PRESETS,
  exportProject,
  getControl,
  loadUserPresets,
  makeProject,
  parsePatch,
  parseProject,
  saveUserPresets,
  setControl,
} from '../src/model/index';
import { lastSession, readSession, rememberSession, storeSession } from '../src/ui/Sessions';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyTimeline, addTimelineTrack } from '../src/timeline/model';
import { defaultMidiSettings } from '../src/midi/settings';

function storage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
  };
}

test('all catalog patches round-trip without substitutions or shared pitch maps', () => {
  assert.equal(ORIGINAL_PRESETS.length, 8);
  assert.deepEqual(
    FACTORY_PRESETS.slice(0, 8).map((p) => p.id),
    [
      'factory-prism-current',
      'factory-subduction',
      'factory-glass-orchard',
      'factory-copper-wire',
      'factory-felt-voltage',
      'factory-polar-drift',
      'factory-acid-relay',
      'factory-silver-choir',
    ],
  );
  assert.equal(new Set(FACTORY_PRESETS.map((p) => p.id)).size, FACTORY_PRESETS.length);
  assert.equal(
    new Set(FACTORY_PRESETS.map((p) => p.visual.pitchHues)).size,
    FACTORY_PRESETS.length,
  );
  for (const p of FACTORY_PRESETS) assert.deepEqual(parsePatch(p), p);
});

test('sound controls round-trip normalized values and macros honor reversible destination ranges', () => {
  const base = structuredClone(FACTORY_PRESETS[0]);
  for (const target of CONTROL_TARGETS)
    for (const value of [0, 0.123, 0.75, 1]) {
      const adjusted = setControl(base, target, value);
      assert.ok(Math.abs(getControl(adjusted, target) - value) < 1e-9, target);
      assert.deepEqual(parsePatch(adjusted), adjusted);
    }
  base.mappings.heat = { target: 'cutoff', min: 0.9, max: 0.1 };
  const edited = setControl(base, 'heat', 0.25);
  assert.ok(Math.abs(getControl(edited, 'cutoff') - 0.7) < 1e-9);
  assert.notEqual(edited.cutoff, base.cutoff);
  assert.equal(setControl(base, 'cutoff', NaN), base);
  const surface = setControl(edited, 'cutoff', 0.5);
  assert.equal(surface.heat, 0.5);
});

test('local save and JSON import restore patch, automation, visual mapping and device profile', () => {
  const patch = structuredClone(FACTORY_PRESETS[4]);
  patch.name = 'Midnight';
  patch.visual.pitchHues[5] = 245;
  patch.visual.yTarget = 'space';
  const phrase = emptyPhrase();
  phrase.layers.push({
    id: 'take-1',
    events: [
      { beat: 0, event: { type: 'noteOn', note: 60, velocity: 0.75, id: 'n1', source: 'device' } },
      { beat: 0.12, event: { type: 'bend', value: 0.22, source: 'device' } },
      { beat: 0.15, event: { type: 'automation', target: 'space', value: 0.51, source: 'device' } },
      { beat: 0.6, event: { type: 'noteOff', note: 60, id: 'n1', source: 'device' } },
    ],
  });
  const midi = defaultMidiSettings();
  midi.selectedId = 'sim-1';
  midi.channel = 3;
  midi.profiles.push({
    id: 'sim-1',
    name: 'Simulated input',
    bindings: [
      { channel: 3, cc: 21, target: 'space', min: 0.2, max: 0.9, inverted: true, pickup: true },
    ],
  });
  const expected = makeProject('Nocturne', patch, phrase, midi);
  const json = exportProject(expected);
  assert.deepEqual(parseProject(json), expected);
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage() });
  try {
    assert.equal(lastSession(), null);
    storeSession(expected, 'rehearsal');
    assert.deepEqual(lastSession(), { id: 'rehearsal', project: expected });
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        setItem() {
          throw Error('Quota exceeded');
        },
      },
    });
    assert.throws(() => storeSession(expected, 'rehearsal'), /Quota/);
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
  const damaged = { ...expected, patch: { ...expected.patch, volume: Infinity } };
  assert.throws(() => parseProject(damaged), /volume/);
  assert.throws(() => parseProject({ ...expected, version: 99 }), /version/);
  assert.throws(() => parseProject('{'), /JSON/);
});

test('user preset shelf is versioned and prevents ambiguous identities', () => {
  const disk = storage(),
    p = { ...FACTORY_PRESETS[2], id: 'user-example' };
  saveUserPresets([p], disk);
  assert.deepEqual(loadUserPresets(disk), [p]);
  assert.throws(() => saveUserPresets([p, p], disk), /IDs/);
  assert.throws(() => saveUserPresets([FACTORY_PRESETS[0]], disk), /IDs/);
  assert.deepEqual(loadUserPresets(disk), [p]);
});

test('original eight factory patches remain within 7 dB of each other on a reference phrase', async () => {
  const { InstrumentDSP } = await import('../src/audio/instrument.js');
  const rate = 48000;
  const levels = ORIGINAL_PRESETS.map((p) => {
    const synth = new InstrumentDSP(rate);
    synth.enqueue({ type: 'patch', values: p, instant: true }, 0);
    [57, 64, 60, 67].forEach((note, i) => {
      synth.enqueue(
        { type: 'noteOn', source: 'calibration', id: String(i), note, velocity: 0.84 },
        i * rate,
      );
      synth.enqueue(
        { type: 'noteOff', source: 'calibration', id: String(i), note },
        (i + 0.82) * rate,
      );
    });
    const left = new Float32Array(128),
      right = new Float32Array(128),
      windows: number[] = [];
    let energy = 0,
      count = 0;
    for (let frame = 0; frame < 4 * rate; frame += left.length) {
      synth.render(left, right, frame);
      for (let n = 0; n < left.length; n++) {
        energy += (left[n] ** 2 + right[n] ** 2) / 2;
        if (++count === rate / 10) {
          windows.push(energy / count);
          count = 0;
          energy = 0;
        }
      }
    }
    // The upper 100 ms windows capture perceived note strength across short
    // plucks and slow pads without penalizing a patch for its intended silence.
    windows.sort((a, b) => a - b);
    return 10 * Math.log10(windows[Math.floor(windows.length * 0.95)]);
  });
  assert.ok(
    levels.every((db) => Number.isFinite(db) && db > -33 && db < -12),
    String(levels),
  );
  assert.ok(Math.max(...levels) - Math.min(...levels) < 7, String(levels));
});

test('version 1 projects migrate to version 4 with a fresh neutral controller configuration', () => {
  const original = makeProject(
    'Legacy sequence',
    FACTORY_PRESETS[6],
    emptyPhrase(),
    defaultMidiSettings(),
  );
  const { controller, ...meta } = original;
  const legacy = { ...meta, version: 1, controller: { sustain: true, pitchBend: 0.8, held: [60] } };
  const parsed = parseProject(JSON.stringify(legacy));
  assert.deepEqual(parsed, original);
  const second = parseProject(legacy);
  assert.notEqual(parsed.controller.faders, second.controller.faders);
  assert.deepEqual(Object.keys(parsed.controller).sort(), Object.keys(controller).sort());
  const oldVersion = JSON.stringify(legacy);
  assert.equal(JSON.parse(oldVersion).version, 1);
  assert.equal(JSON.parse(exportProject(parsed)).version, 4);
});

test('version 2 projects retain all virtual-controller preferences and omit transient gestures', () => {
  const faders: ControlTarget[] = [
    'volume',
    'volume',
    'edge',
    'motion',
    'chorus',
    'sub',
    'drive',
    'cutoff',
  ];
  const controller = {
    ...defaultControllerSettings(),
    velocity: 117,
    velocityMode: 'fixed' as const,
    octave: -2,
    padRoot: 9,
    padScale: 'minor' as const,
    layout: 'pads' as const,
    faders,
  };
  const saved = makeProject(
    'Fixed pads',
    FACTORY_PRESETS[2],
    emptyPhrase(),
    defaultMidiSettings(),
    controller,
  );
  const supplied = {
    ...saved,
    controller: {
      ...controller,
      sustain: true,
      notes: [60, 64],
      pressure: 1,
      pitchBend: -1,
      mod: 0.7,
    },
  };
  assert.deepEqual(parseProject(supplied).controller, controller);
  const exported = JSON.parse(exportProject(parseProject(supplied)));
  assert.deepEqual(exported.controller, controller);
  assert.notEqual(faders, saved.controller.faders);
  faders[0] = 'noise';
  assert.equal(saved.controller.faders[0], 'volume');
  for (const invalid of [
    { velocity: 0 },
    { velocity: 128 },
    { velocity: 98.5 },
    { velocityMode: 'random' },
    { octave: -4 },
    { padRoot: 12 },
    { padScale: 'blues' },
    { layout: 'drum' },
    { faders: saved.controller.faders.slice(1) },
    { faders: [...saved.controller.faders.slice(1), 'unknown'] },
  ])
    assert.throws(() => parseProject({ ...saved, controller: { ...controller, ...invalid } }));
  assert.throws(() => parseProject({ ...saved, controller: undefined }));
  assert.throws(() => parseProject({ ...saved, controller: null }));
  assert.throws(() => parseProject(JSON.stringify('界'.repeat(6_000_000))), /16 MiB/);
});

test('a stale or unwritable last-session index recovers the most recent readable local project', () => {
  const prefix = 'chromaforge.session.v1.',
    index = 'chromaforge.last-session';
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const data: Record<string, string> = Object.create(null);
  let blockIndex = false;
  const disk = new Proxy(data, {
    get: (target, k: string) => {
      if (k === 'getItem') return (key: string) => target[key] ?? null;
      if (k === 'setItem')
        return (key: string, value: string) => {
          if (blockIndex && key === index) throw Error('Quota exceeded');
          target[key] = value;
        };
      if (k === 'removeItem')
        return (key: string) => {
          delete target[key];
        };
      return target[k];
    },
  });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: disk });
  try {
    const old = makeProject(
      'Old project',
      FACTORY_PRESETS[1],
      emptyPhrase(),
      defaultMidiSettings(),
    );
    const { controller: _controller, ...legacyFields } = old;
    data[prefix + 'old'] = JSON.stringify({ time: 1, project: { ...legacyFields, version: 1 } });
    data[index] = 'old';
    assert.deepEqual(lastSession(), { id: 'old', project: old });
    const next = { ...old, name: 'Recovered project' };
    rememberSession(null);
    assert.equal(lastSession(), null);
    assert.deepEqual(readSession('old'), old);
    assert.equal(lastSession(), null);
    rememberSession('old');
    assert.equal(lastSession()?.id, 'old');
    blockIndex = true;
    assert.throws(() => rememberSession(null), /Quota exceeded/);
    storeSession(next, 'new');
    assert.equal(data[index], undefined);
    assert.deepEqual(lastSession(), { id: 'new', project: next });
    data[index] = 'lost';
    data[prefix + 'lost'] = '{malformed';
    data[prefix + 'broken'] = JSON.stringify({
      time: Date.now() + 10000,
      project: { ...next, version: 99 },
    });
    const restored = lastSession();
    assert.equal(restored?.id, 'new');
    assert.match(restored?.recoveryMessage ?? '', /Restored/);
    assert.equal(data[prefix + 'lost'], '{malformed');
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('the longest supported MIDI port ID can be saved together with its recorded keys', () => {
  const midi = defaultMidiSettings(),
    phrase = emptyPhrase();
  const port = 'd'.repeat(1024),
    source = 'midi:' + port + ':16',
    id = source + '/10001';
  midi.selectedId = port;
  midi.profiles.push({ id: port, name: 'Long OS identity', bindings: [] });
  phrase.layers.push({
    id: 'take',
    events: [
      { beat: 0, event: { type: 'noteOn', source, id, note: 36, velocity: 0.9 } },
      { beat: 1, event: { type: 'noteOff', source, id, note: 36 } },
    ],
  });
  const p = makeProject('Long device ID', FACTORY_PRESETS[1], phrase, midi);
  assert.deepEqual(parseProject(exportProject(p)), p);
});

test('version 3 keeps Studio arrangement and starts its migrated audio timeline at the same tempo', () => {
  const phrase = { ...emptyPhrase(), bpm: 143 };
  const original = makeProject('Older song', FACTORY_PRESETS[0], phrase, defaultMidiSettings());
  const { timeline: _unused, ...v3 } = original;
  const migrated = parseProject({ ...v3, version: 3 });
  assert.equal(migrated.version, 4);
  assert.deepEqual(migrated.studio, original.studio);
  assert.deepEqual(migrated.timeline.tempo, [{ beat: 0, bpm: 143 }]);
  assert.throws(() => parseProject({ ...migrated, timeline: {} }), /timeline|tempo|version/i);
});

test('project format records otherwise idle FM controls and stored parameters only when required', () => {
  const ordinary = makeProject(
    'Compatibility',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
  );
  assert.equal(ordinary.version, 4);
  const assertV6 = (p: typeof ordinary) => {
    const serialized = exportProject(p);
    assert.equal(JSON.parse(serialized).version, 6);
    assert.deepEqual(parseProject(serialized), { ...p, version: 6 });
  };
  const faders = structuredClone(ordinary);
  faders.controller.faders[0] = 'fmIndex';
  assertV6(faders);
  const xy = structuredClone(ordinary);
  xy.patch.visual.yTarget = 'fmRatio';
  assertV6(xy);
  const device = structuredClone(ordinary);
  device.midi.profiles.push({
    id: 'offline-controller',
    name: 'Saved controller',
    bindings: [
      { channel: 1, cc: 25, target: 'fmIndex', min: 0, max: 1, pickup: true, inverted: false },
    ],
  });
  assert.equal(device.midi.selectedId, null);
  assertV6(device);
  const untouchedWaveforms = structuredClone(ordinary);
  untouchedWaveforms.patch.fmDecay = 1.25;
  assertV6(untouchedWaveforms);
  assert.equal(JSON.parse(exportProject(ordinary)).version, 4);
});

test('portable projects require v9 only when the mix uses the center-unity pan law', () => {
  const old = makeProject('Pan recall', ORIGINAL_PRESETS[0], emptyPhrase(), defaultMidiSettings());
  const timeline = addTimelineTrack(emptyTimeline());
  const legacy = parseProject({ ...old, timeline });
  const balanced = parseProject({ ...legacy, timeline: {
    ...timeline, tracks: timeline.tracks.map((track) => ({ ...track, panLaw: 'constant-power-balance' }))
  } });
  assert.ok(legacy.version < 9);
  assert.equal(balanced.version, 9);
  assert.deepEqual(parseProject(exportProject(balanced)), balanced);
  assert.equal(parseProject({ ...balanced, timeline }).version, legacy.version);
});
