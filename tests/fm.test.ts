import assert from 'node:assert/strict';
import test from 'node:test';
import { InstrumentDSP } from '../src/audio/instrument.js';
import {
  FACTORY_PRESETS,
  FM_DEFAULTS,
  parsePatch,
  makeProject,
  parseProject,
  setControl,
} from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { applyFmVoicing, FM_VOICINGS } from '../src/design/fm';

const rate = 24000;
const dry = {
  osc1: 'fm',
  osc2: 'sine',
  fmRatio: 1.5,
  fmDecay: 0,
  fmIndex: 2,
  mix: 0,
  sub: 0,
  noise: 0,
  attack: 0.002,
  decay: 0.1,
  sustain: 1,
  tune1: 0,
  tune2: 0,
  detune: 0,
  filterAmount: 0,
  lfoDepth: 0,
  velocitySensitivity: 0,
  cutoff: 10000,
  resonance: 0.71,
  reverb: 0,
  delay: 0,
  drive: 0,
  chorus: 0,
};
function source(params: object, note = 69) {
  const dsp = new InstrumentDSP(rate);
  dsp.enqueue(
    { type: 'patch', values: { ...FACTORY_PRESETS[0], ...dry, ...params }, instant: true },
    0,
  );
  dsp.enqueue({ type: 'noteOn', id: '1', note, velocity: 1, source: 'key' }, 0);
  const l = new Float32Array(rate),
    r = new Float32Array(rate);
  dsp.render(l, r, 0);
  return l;
}
function power(w: Float32Array, f: number, from = 0.2, to = 0.8) {
  let a = 0,
    b = 0;
  const n = Math.floor((to - from) * rate),
    start = Math.round(from * rate);
  for (let i = 0; i < n; i++) {
    const x = w[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
    const p = (2 * Math.PI * i * f) / rate;
    a += x * Math.cos(p);
    b += x * Math.sin(p);
  }
  return (4 * Math.hypot(a, b)) / n;
}
test('two-operator FM produces ratio-dependent sidebands and phase-coherent zero-index sine carriers in both slots', () => {
  const pure = source({ osc1: 'sine' }),
    zero = source({ fmIndex: 0 });
  assert.deepEqual(pure, zero);
  const mod = source({});
  assert.ok(power(mod, 1100) > 0.025);
  assert.ok(power(mod, 220) > 0.025);
  assert.ok(power(mod, 1100) > power(pure, 1100) * 150);
  const octave = source({ fmRatio: 2 }),
    other = source({ osc2: 'fm', osc1: 'sine', mix: 1 });
  assert.ok(power(octave, 1320) > 0.005 && power(octave, 1320) > 100 * power(pure, 1320));
  assert.ok(power(octave, 1100) < 0.002);
  assert.ok(power(other, 1100) > 0.025);
});
test('a decaying FM index darkens the held note and high registers taper potentially aliased sidebands', () => {
  const decaying = source({ fmDecay: 0.16 });
  assert.ok(power(decaying, 1100, 0.025, 0.125) > 15 * power(decaying, 1100, 0.7, 0.9));
  const high = source({ fmRatio: 12, fmIndex: 10 }, 120),
    ref = source({ osc1: 'sine' }, 120);
  assert.deepEqual(high, ref);
});
test('FM patches, voicings and assignable automation survive project transfer; older patches recover the defaults', () => {
  const legacy: Record<string, unknown> = { ...FACTORY_PRESETS[0] };
  for (const k of Object.keys(FM_DEFAULTS)) delete legacy[k];
  assert.deepEqual(parsePatch(legacy), FACTORY_PRESETS[0]);
  for (const { values } of FM_VOICINGS) {
    const start = FACTORY_PRESETS[0];
    const p = parsePatch(applyFmVoicing(start, values));
    assert.deepEqual(p.mappings, start.mappings);
    const { target, min, max } = p.mappings.space;
    assert.equal(target, 'reverb');
    assert.equal(p.space, (values.reverb - min) / (max - min));
    const saved = makeProject('FM', p, emptyPhrase(), defaultMidiSettings());
    assert.deepEqual(parseProject(JSON.parse(JSON.stringify(saved))).patch, p);
    assert.equal(setControl(p, 'fmIndex', 0.75).fmIndex, 7.5);
  }
  assert.throws(() => parsePatch({ ...legacy, fmRatio: 0 }));
  assert.throws(() => parsePatch({ ...legacy, lfoShape: 'fm' }));
});
