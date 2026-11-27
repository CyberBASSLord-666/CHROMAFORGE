import assert from 'node:assert/strict';
import test from 'node:test';
import { InstrumentDSP } from '../src/audio/instrument.js';
import {
  FACTORY_PRESETS,
  getPresetInfo,
  parsePatch,
  getControl,
  setControl,
  makeProject,
  parseProject,
  type Patch,
} from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { referenceLevel, registerPeak } from './preset-levels';

const rate = 48000;
const dry: Patch = {
  ...FACTORY_PRESETS[0],
  osc1: 'string',
  osc2: 'sine',
  mix: 0,
  sub: 0,
  noise: 0,
  detune: 0,
  tune1: 0,
  tune2: 0,
  attack: 0.002,
  decay: 0.03,
  sustain: 1,
  release: 0.045,
  lfoDepth: 0,
  velocitySensitivity: 0,
  cutoff: 15000,
  resonance: 0.71,
  filterAmount: 0,
  drive: 0,
  delay: 0,
  reverb: 0,
  chorus: 0,
  volume: 0.72,
  stringSympathy: 0,
  stringDamping: 0.34,
  stringDecay: 2.2,
  stringPosition: 0.19,
  stringExciter: 'finger',
};
function pcm(note: number, changes: Partial<Patch> = {}, seconds = 1.05, sampleRate = rate) {
  const dsp = new InstrumentDSP(sampleRate);
  dsp.apply({ type: 'patch', instant: true, values: { ...dry, ...changes } });
  dsp.apply({ type: 'noteOn', note, id: '1', source: 'test', velocity: 0.84 });
  const left = new Float32Array(Math.ceil(sampleRate * seconds)),
    right = new Float32Array(left.length);
  dsp.render(left, right, 0);
  return left;
}
function spectrum(w: Float32Array, hz: number, t: number, window: number, sampleRate = rate) {
  const start = Math.round(t * sampleRate),
    n = Math.floor(window * sampleRate);
  let a = 0,
    b = 0;
  for (let i = 0; i < n; i++) {
    const j = start + i,
      phase = (2 * Math.PI * hz * j) / sampleRate,
      y = w[j] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
    a += y * Math.cos(phase);
    b -= y * Math.sin(phase);
  }
  return { level: (4 * Math.hypot(a, b)) / n, phase: Math.atan2(b, a) };
}
test('fractional waveguides agree with MIDI pitch from C1 to C8 at 44.1 and 48 kHz and track fundamental T60', () => {
  for (const sampleRate of [44100, 48000]) {
    for (const note of [24, 36, 48, 60, 69, 85, 96, 108]) {
      const hz = 440 * 2 ** ((note - 69) / 12);
      const w = pcm(note, {}, 1.38, sampleRate),
        a = spectrum(w, hz, 0.12, 0.2, sampleRate),
        b = spectrum(w, hz, 1.02, 0.2, sampleRate);
      assert.ok(a.level > 0.013, note + ' fundamental amplitude ' + a.level);
      const d = b.phase - a.phase;
      const measured = hz + Math.atan2(Math.sin(d), Math.cos(d)) / (2 * Math.PI * 0.9);
      assert.ok(Math.abs(1200 * Math.log2(measured / hz)) < 0.7, note + ' measured ' + measured);
      assert.ok(
        Math.abs(20 * Math.log10(b.level / a.level) + (60 * 0.9) / 2.2) < 0.45,
        note + ' T60',
      );
    }
  }
});
test('finger, plectrum and hammer produce distinguishable harmonic envelopes in low, middle and high registers', () => {
  for (const note of [36, 60, 84]) {
    const hz = 440 * 2 ** ((note - 69) / 12),
      maps: number[][] = [];
    for (const stringExciter of ['finger', 'pick', 'hammer'] as const) {
      const w = pcm(note, { stringExciter, stringDamping: 0.22, stringDecay: 3.5 }, 0.39);
      const mags = Array.from(
        { length: 7 },
        (_, i) => spectrum(w, hz * (i + 1), 0.022, 0.11).level,
      );
      assert.ok(mags[0] > 0.012);
      maps.push(mags.map((a) => a / mags[0]));
    }
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < i; j++)
        assert.ok(
          maps[i].reduce((s, x, k) => s + Math.abs(x - maps[j][k]), 0) > 0.13,
          'excitation spectra ' + note + '/' + i + '/' + j,
        );
  }
  const bright = pcm(48, { stringDamping: 0 }),
    dark = pcm(48, { stringDamping: 1 });
  const hz = 440 * 2 ** ((48 - 69) / 12) * 14;
  assert.ok(spectrum(bright, hz, 0.51, 0.17).level > 2 * spectrum(dark, hz, 0.51, 0.17).level);
  const short = pcm(60, { stringDecay: 0.52 }),
    long = pcm(60, { stringDecay: 5 });
  assert.ok(
    spectrum(long, 261.6256, 0.76, 0.18).level > 200 * spectrum(short, 261.6256, 0.76, 0.18).level,
  );
  assert.notDeepEqual(pcm(57, { stringSympathy: 1 }, 0.39), pcm(57, { stringSympathy: 0 }, 0.39));
});
test('a double string follows bend, pedal and amp release; repeated-note bursts recycle bounded buffers without residual sound', () => {
  const dsp = new InstrumentDSP(rate, 16);
  dsp.apply({
    type: 'patch',
    instant: true,
    values: {
      ...dry,
      osc2: 'string',
      mix: 0.42,
      stringExciter: 'pick',
      stringSympathy: 0.5,
      stringDecay: 4,
      bendRange: 2,
    },
  });
  dsp.apply({ type: 'bend', source: 'a', value: 1 });
  dsp.apply({ type: 'sustain', source: 'a', value: 1 });
  dsp.apply({ type: 'noteOn', source: 'a', id: '1', note: 67, velocity: 1 });
  dsp.apply({ type: 'noteOff', source: 'a', id: '1', note: 67 });
  const l = new Float32Array(rate * 0.42),
    r = new Float32Array(l.length);
  dsp.render(l, r, 0);
  assert.ok(spectrum(l, 440, 0.12, 0.22).level > 0.015);
  assert.ok(spectrum(l, 391.995, 0.12, 0.22).level < 0.001);
  dsp.apply({ type: 'sustain', source: 'a', value: 0 });
  dsp.render(l, r, l.length);
  assert.ok(l.slice(-100).every((x) => x === 0));
  const small = new Float32Array(128),
    right = new Float32Array(128);
  for (let i = 0; i < 800; i++) {
    dsp.apply({
      type: 'noteOn',
      source: 'same',
      id: String(i),
      note: 30 + (i % 54),
      velocity: (20 + (i % 106)) / 127,
    });
    if (i % 4 === 0) dsp.render(small, right, i * 128);
    assert.ok(dsp.voices.length <= 20);
  }
  const allocated =
    dsp.stringPool.length +
    dsp.voices.reduce(
      (n: number, v: { stringA?: unknown; stringB?: unknown }) =>
        n + Number(!!v.stringA) + Number(!!v.stringB),
      0,
    );
  assert.ok(allocated <= 40);
  assert.ok(small.every((x) => Number.isFinite(x) && Math.abs(x) < 4));
  dsp.apply({ type: 'panic' });
  dsp.render(l, r, rate);
  assert.ok(l.slice(-128).every((x) => x === 0));
  assert.equal(dsp.voices.length, 0);
  assert.equal(dsp.stringPool.length, allocated);
});
test('eight new programs round-trip with measured headroom and all string mappings preserve normalized endpoints', () => {
  const strings = FACTORY_PRESETS.filter((p) => getPresetInfo(p.id)?.pack === 'String Workshop');
  assert.equal(strings.length, 8);
  for (const p of strings) {
    assert.deepEqual(parsePatch(p), p);
    const project = makeProject(p.name, p, emptyPhrase(), defaultMidiSettings());
    assert.equal(project.version, 8);
    assert.deepEqual(parseProject(JSON.parse(JSON.stringify(project))).patch, p);
    assert.ok(Math.abs(referenceLevel(p).db + 24) < 0.1, p.name);
    assert.ok(registerPeak(p) < 0.721, p.name);
  }
  for (const target of [
    'stringPosition',
    'stringDamping',
    'stringDecay',
    'stringSympathy',
  ] as const) {
    for (const n of [0, 0.33, 1])
      assert.ok(Math.abs(getControl(setControl(FACTORY_PRESETS[0], target, n), target) - n) < 1e-8);
  }
  assert.throws(() => parsePatch({ ...dry, stringDecay: 0 }));
  assert.throws(() => parsePatch({ ...dry, stringExciter: 'invalid' }));
});
