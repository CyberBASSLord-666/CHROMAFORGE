import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { Fm4Voice, InstrumentDSP } from '../src/audio/instrument.js';
import { defaultFm4, parseFm4, patchUsesFm4, FM4_ALGORITHMS, type Fm4Patch } from '../src/model/fm4';
import { FACTORY_PRESETS, makeProject, parsePatch, parseProject, type Patch } from '../src/model';
import { applyFm4Voicing, FM4_VOICINGS } from '../src/design/fm4Voicings';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { SynthEngine } from '../src/audio';
import { MixStem } from '../src/audio/stem';

const rms = (samples: ArrayLike<number>) => Math.sqrt(Array.from(samples).reduce((sum, n) => sum + n * n, 0) / samples.length);
function held(algorithm: Fm4Patch['algorithm'] = 'fan'): Fm4Patch {
  const fm = defaultFm4();
  fm.algorithm = algorithm;
  fm.operators.forEach((op, i) => Object.assign(op, { ratio: i + 1, level: 1, attack: 0.001, decay: 0.1, sustain: 1, release: 0.2 }));
  return fm;
}
function raw(fm: Fm4Patch, hz = 110, rate = 24000, phase = 0) {
  const voice = new Fm4Voice(rate, fm, phase);
  voice.setFrequency(hz / rate);
  const data = new Float64Array(rate / 2);
  for (let frame = 0; frame < data.length; frame++) data[frame] = voice.sample(true);
  return { voice, data };
}
function component(data: Float64Array, hz: number, rate = 24000) {
  let re = 0, im = 0;
  const start = Math.floor(data.length / 3), count = data.length - start;
  for (let i = 0; i < count; i++) {
    const sample = data[start + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / count));
    const angle = 2 * Math.PI * hz * i / rate;
    re += sample * Math.cos(angle); im += sample * Math.sin(angle);
  }
  return 4 * Math.hypot(re, im) / count;
}
const dry: Partial<Patch> = {
  osc1: 'fm4', osc2: 'fm4', mix: 0.37, sub: 0, noise: 0, detune: 0, tune1: 0, tune2: 0,
  attack: 0.004, decay: 0.4, sustain: 0.8, release: 0.5, cutoff: 10000, resonance: 0.71,
  lfoDepth: 0, filterAmount: 0, delay: 0, reverb: 0, chorus: 0, drive: 0,
};

test('legacy two-operator stereo output keeps its captured pre-FM4 PCM fingerprint', () => {
  const synth = new InstrumentDSP(48000);
  synth.enqueue({ type: 'patch', values: { ...FACTORY_PRESETS[0], osc1: 'fm', osc2: 'fm', fmRatio: 2.37,
    fmIndex: 4.13, fmDecay: 0.41, tune1: 0, tune2: 7, detune: 9, mix: 0.41, sub: 0, noise: 0,
    attack: 0.004, decay: 0.8, sustain: 0.37, release: 0.2, lfoDepth: 0, filterAmount: 0.2,
    cutoff: 8500, resonance: 0.71, delay: 0, reverb: 0, chorus: 0, drive: 0, velocitySensitivity: 0.73 }, instant: true }, 0);
  synth.enqueue({ type: 'noteOn', source: 'fixture', id: 'one', note: 61, velocity: 0.83 }, 0);
  synth.enqueue({ type: 'noteExpression', source: 'fixture', id: 'one', note: 61, dimension: 'pitch', value: 3 }, 6000);
  synth.enqueue({ type: 'noteOn', source: 'fixture', id: 'two', note: 70, velocity: 0.54 }, 7200);
  synth.enqueue({ type: 'noteOff', source: 'fixture', id: 'one', note: 61 }, 14400);
  synth.enqueue({ type: 'noteOff', source: 'fixture', id: 'two', note: 70 }, 17000);
  const left = new Float32Array(24000), right = new Float32Array(24000);
  synth.render(left, right, 0);
  const fingerprint = createHash('sha256').update(Buffer.from(left.buffer)).update(Buffer.from(right.buffer)).digest('hex');
  assert.equal(fingerprint, '603201a6152a84a992702fb112df7ea3533e55d45446822e4f476608d752ee88');
});

test('operator algorithms produce the selected carrier spectra and independent paired paths', () => {
  const additive = raw(held('additive'));
  for (const frequency of [110, 220, 330, 440]) assert.ok(component(additive.data, frequency) > 0.24);
  const pairs = held('pairs');
  pairs.operators[2].level = 0;
  const before = raw(pairs).data;
  pairs.operators[3].ratio = 13.7; pairs.operators[3].level = 0.17; pairs.feedback = 0.95;
  assert.deepEqual(raw(pairs).data, before, 'the inaudible second pair cannot modulate the first pair');
  const fan = held('fan');
  fan.operators[1].level = 0; fan.operators[2].level = 0;
  fan.operators[3].ratio = 3.5; fan.operators[3].level = 0.2;
  assert.ok(component(raw(fan, 100).data, 450) > 0.4, 'operator 4 produces the expected inharmonic sideband');
  fan.algorithm = 'stack';
  assert.ok(component(raw(fan, 100).data, 450) < 0.0001, 'muted intervening operators stop the stack path');
});

test('each operator has its own attack, sustain and captured note-release envelope', () => {
  const fm = held('additive');
  fm.operators[0].attack = 0.1; fm.operators[1].attack = 0.001;
  fm.operators[0].release = 0.02; fm.operators[1].release = 0.2;
  const voice = new Fm4Voice(24000, fm);
  voice.setFrequency(110 / 24000);
  for (let i = 0; i < 1200; i++) voice.sample(true);
  assert.ok(Math.abs(voice.envelopes[0] - 0.5) < 0.001);
  assert.equal(voice.envelopes[1], 1);
  for (let i = 0; i < 1200; i++) voice.sample(false);
  assert.equal(voice.envelopes[0], 0);
  assert.ok(voice.envelopes[1] > 0.74 && voice.envelopes[1] < 0.76);
});

test('A and B keep separate operator state while per-note pitch and sustain reach the actual FM voices', () => {
  const dsp = new InstrumentDSP(24000);
  dsp.enqueue({ type: 'patch', values: { ...FACTORY_PRESETS[0], ...dry, fm4: held('pairs') }, instant: true }, 0);
  dsp.enqueue({ type: 'noteOn', source: 'mpe', id: 'one', note: 60, velocity: 1 }, 0);
  dsp.enqueue({ type: 'noteOn', source: 'mpe', id: 'two', note: 60, velocity: 0.7 }, 0);
  const render = (at: number, count: number) => dsp.render(new Float32Array(count), new Float32Array(count), at);
  render(0, 1000);
  const one = dsp.voices.find((v) => v.id === 'one')!, two = dsp.voices.find((v) => v.id === 'two')!;
  assert.notEqual(one.fm4A, one.fm4B);
  assert.notEqual(one.fm4A, two.fm4A);
  assert.notDeepEqual(one.fm4A.phases, one.fm4B.phases);
  dsp.enqueue({ type: 'noteExpression', source: 'mpe', id: 'one', note: 60, dimension: 'pitch', value: 12 }, 1000);
  dsp.enqueue({ type: 'noteExpression', source: 'mpe', id: 'one', note: 60, dimension: 'pressure', value: 0.8 }, 1000);
  dsp.enqueue({ type: 'sustain', source: 'mpe', value: 1 }, 1100);
  dsp.enqueue({ type: 'noteOff', source: 'mpe', id: 'one', note: 60 }, 1200);
  render(1000, 4000);
  assert.ok(one.fm4A.base / two.fm4A.base > 1.999);
  assert.ok(one.pressure > 0.79 && two.pressure === 0);
  assert.equal(one.fm4A.held, true, 'pedal keeps the operator envelopes held after key-up');
  dsp.enqueue({ type: 'sustain', source: 'mpe', value: 0 }, 5000);
  render(5000, 256);
  assert.equal(one.fm4A.held, false);
  assert.equal(two.fm4A.held, true, 'the physically held second note is unaffected');
});

test('FM4 live-sized quanta and a complete offline buffer have sample-identical note, edit and release output', () => {
  const render = (block: number) => {
    const dsp = new InstrumentDSP(24000), fm = defaultFm4(), changed = structuredClone(fm);
    changed.algorithm = 'stack'; changed.feedback = 0.61; changed.operators[1].ratio = 3.17;
    dsp.enqueue({ type: 'patch', values: { ...FACTORY_PRESETS[0], ...dry, fm4: fm }, instant: true }, 0);
    dsp.enqueue({ type: 'noteOn', source: 'song', id: 'one', note: 66, velocity: 0.8 }, 37);
    dsp.enqueue({ type: 'patch', values: { fm4: changed } }, 1237);
    dsp.enqueue({ type: 'noteExpression', source: 'song', id: 'one', note: 66, dimension: 'pitch', value: 1.5 }, 2573);
    dsp.enqueue({ type: 'noteOff', source: 'song', id: 'one', note: 66 }, 5301);
    const left = new Float32Array(12000), right = new Float32Array(12000);
    for (let start = 0; start < left.length; start += block)
      dsp.render(left.subarray(start, start + block), right.subarray(start, start + block), start);
    return { left, right };
  };
  const offline = render(12000);
  assert.ok(rms(offline.left) > 0.005);
  assert.deepEqual(render(128), offline);
  assert.deepEqual(render(512), offline);
});

test('bounded feedback and high-register ratio handling remain finite at multiple rendering rates', () => {
  for (const rate of [24000, 44100, 96000]) for (const algorithm of FM4_ALGORITHMS) {
    const fm = held(algorithm);
    fm.feedback = 0.95;
    fm.operators.forEach((op, i) => { op.ratio = [1, 4.31, 8.77, 16][i]; });
    const { data } = raw(fm, 3135.96, rate);
    assert.ok(data.every(Number.isFinite));
    assert.ok(data.every((sample) => Math.abs(sample) <= 1.000001));
  }
  const high = held('fan');
  high.operators.slice(1).forEach((op) => { op.ratio = 16; });
  const stressed = raw(high, 3000).data;
  high.operators.slice(1).forEach((op) => { op.level = 0; });
  assert.deepEqual(stressed, raw(high, 3000).data, 'out-of-band modulators are faded out instead of folded');
  assert.ok(component(stressed, 3000) > 0.999);
  assert.ok(component(stressed, 6000) < 0.00001 && component(stressed, 9000) < 0.00001);
});

test('FM4 configurations and original voicings survive project transfer with strict bounded parsing', () => {
  assert.equal(patchUsesFm4(FACTORY_PRESETS[0]), false);
  assert.equal(patchUsesFm4({ ...FACTORY_PRESETS[0], fm4: defaultFm4() }), true);
  for (const { values } of FM4_VOICINGS) {
    const patch = parsePatch(applyFm4Voicing(FACTORY_PRESETS[0], values));
    const project = makeProject('Four operators', patch, emptyPhrase(), defaultMidiSettings());
    assert.equal(project.version, 18);
    assert.deepEqual(parseProject(JSON.parse(JSON.stringify(project))).patch, patch);
    assert.equal(parseProject({ ...project, version: 17 }).version, 18, 'the current parser upgrades the required output format');
  }
  const bad = (mutate: (value: any) => void) => { const p = defaultFm4(); mutate(p); assert.throws(() => parseFm4(p)); };
  bad((p) => p.operators.pop()); bad((p) => p.algorithm = 'instant-feedback-loop');
  bad((p) => p.feedback = 1); bad((p) => p.operators[0].ratio = Number.NaN);
  bad((p) => p.operators[1].level = -1); bad((p) => p.operators[2].release = 0);
  bad((p) => p.operators[3].attack = Infinity); bad((p) => p.operators[0].code = 'execute');
  assert.deepEqual(parseFm4(defaultFm4()), defaultFm4());
  const old = makeProject('Original patch', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings());
  assert.ok(old.version < 18 && !Object.hasOwn(old.patch, 'fm4'));
  const studio = emptyStudio();
  studio.tracks = [newTrack('synth', 'Four operators', { ...FACTORY_PRESETS[0], osc2: 'fm4' })];
  assert.equal(makeProject('Track only', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings(), undefined, studio).version, 18);
});

test('full performance and Studio patch changes reset omitted FM4 state while automation preserves it', (t) => {
  const sent: { event: { type: string; values?: Record<string, unknown> } }[] = [];
  class Node {
    gain = { value: 0 };
    port = { postMessage: (message: typeof sent[number]) => sent.push(message) };
    connect(next: Node) { return next; }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'AudioWorkletNode');
  Object.defineProperty(globalThis, 'AudioWorkletNode', { configurable: true, value: Node });
  t.after(() => previous ? Object.defineProperty(globalThis, 'AudioWorkletNode', previous) : Reflect.deleteProperty(globalThis, 'AudioWorkletNode'));
  const engine = new SynthEngine();
  Object.assign(engine, { instrument: new Node() });
  const context = { currentTime: 0, createGain: () => new Node(), createStereoPanner: () => new Node() } as unknown as BaseAudioContext;
  const stem = new MixStem(context, new Node() as unknown as AudioNode, assert.fail);
  const custom = { ...FACTORY_PRESETS[0], ...dry, fm4: held('stack') } as Patch;
  const automatic = { ...FACTORY_PRESETS[0], ...dry } as Patch;
  for (const owner of [engine, stem]) {
    sent.length = 0;
    owner.setPatch(custom);
    owner.setPatch(automatic);
    const patches = sent.filter((message) => message.event.type === 'patch');
    assert.deepEqual(patches[0].event.values!.fm4, custom.fm4);
    assert.equal(patches[1].event.values!.fm4, null, 'a default FM4 wave cannot inherit a prior custom algorithm');
    const dsp = new InstrumentDSP(24000);
    for (const message of patches) dsp.apply({ ...message.event, instant: true });
    assert.equal(dsp.p.fm4, null);
    owner.setPatch(custom);
    const automation = { type: 'automation' as const, source: 'song', target: 'cutoff' as const, value: 0.5 };
    if (owner instanceof SynthEngine) owner.dispatch(automation); else owner.event(automation, 0);
    assert.equal(Object.hasOwn(sent.at(-1)!.event.values!, 'fm4'), false);
  }
});
