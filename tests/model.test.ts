import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CONTROL_TARGETS,
  FACTORY_PRESETS,
  exportProject,
  getControl,
  loadUserPresets,
  makeProject,
  parsePatch,
  parseProject,
  saveUserPresets,
  setControl,
} from '../src/model/index';
import { lastSession, storeSession } from '../src/ui/Sessions';
import { emptyPhrase } from '../src/loop/phrase';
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

test('all eight patches round-trip without default substitutions or shared visual arrays', () => {
  assert.equal(FACTORY_PRESETS.length, 8);
  assert.equal(new Set(FACTORY_PRESETS.map((p) => p.id)).size, 8);
  assert.equal(new Set(FACTORY_PRESETS.map((p) => p.visual.pitchHues)).size, 8);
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
  assert.throws(() => parseProject({ ...expected, version: 2 }), /version/);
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

test('factory patches remain within 7 dB of each other on a reference phrase', async () => {
  const { InstrumentDSP } = await import('../src/audio/instrument.js');
  const rate = 48000;
  const levels = FACTORY_PRESETS.map((p) => {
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
