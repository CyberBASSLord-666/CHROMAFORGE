import assert from 'node:assert/strict';
import test from 'node:test';
import { InstrumentDSP } from '../src/audio/instrument.js';
import { MpeReceiver } from '../src/midi/mpe';
import { decodeMidi } from '../src/midi/protocol';
import { DEFAULT_MPE, parseMpeSettings, type MpeMode } from '../src/midi/settings';
import { MPE_SLIDE_CENTER, type PerformanceEvent } from '../src/model/types';
import { emptyPhrase, parsePhrase } from '../src/loop/phrase';
import { Take } from '../src/loop/take';
import { rulesForLayer, variedEvent } from '../src/loop/noteVariation';

function setup(mode: MpeMode = 'lower', emit = (_: PerformanceEvent) => {}) {
  const events: PerformanceEvent[] = [];
  const cleared: string[] = [];
  const ordinary: number[][] = [];
  const receiver = new MpeReceiver({
    emit: (e) => {
      events.push(e);
      emit(e);
    },
    clear: (source) => cleared.push(source),
    cc: (_source, channel, cc, value) => ordinary.push([channel, cc, value]),
    changed: () => {},
  });
  receiver.configure('hardware', { ...DEFAULT_MPE, mode, memberRange: 12 });
  const midi = (...bytes: number[]) => receiver.handle(decodeMidi(bytes)!);
  const rpn = (ch: number, parameter: number, msb: number) => {
    const status = 0xb0 + ch - 1;
    midi(status, 101, 0);
    midi(status, 100, parameter);
    midi(status, 6, msb);
    midi(status, 101, 127);
    midi(status, 100, 127);
  };
  return { events, cleared, ordinary, receiver, midi, rpn };
}

test('MPE channel reuse freezes lifted fingers and repeated note releases match attack order', () => {
  const { events, midi, ordinary, receiver, cleared } = setup();
  midi(0xe1, 127, 127);
  midi(0x91, 60, 96);
  midi(0x91, 60, 100);
  midi(0x92, 60, 68);
  const [first, second, third] = events.filter((e) => e.type === 'noteOn');
  assert.equal(new Set([first.id, second.id, third.id]).size, 3);
  assert.equal(third.source, first.source);
  assert.deepEqual(
    events
      .filter((e) => e.type === 'noteExpression' && e.dimension === 'pitch')
      .map((e) => e.value),
    [12, 12, 0],
  );
  events.length = 0;
  midi(0xb0, 64, 127);
  midi(0x91, 60, 0);
  midi(0xd1, 99);
  midi(0xb2, 74, 5);
  midi(0xe0, 127, 127);
  midi(0xb0, 1, 75);
  midi(0x81, 60, 0);
  midi(0xb0, 64, 0);
  assert.deepEqual(
    events.filter((e) => e.type === 'noteOff').map((e) => e.id),
    [first.id, second.id],
  );
  assert.deepEqual(
    events.filter((e) => e.type === 'noteExpression').map((e) => [e.id, e.dimension, e.value]),
    [
      [second.id, 'pressure', 99 / 127],
      [third.id, 'slide', 5 / 127],
    ],
  );
  assert.deepEqual(
    events.filter((e) => e.type === 'zoneExpression').map((e) => [e.dimension, e.value]),
    [['pitch', 2]],
  );
  assert.deepEqual(ordinary, [[1, 1, 75]]);
  receiver.clearPerformance();
  assert.ok(cleared.includes(third.source));
  assert.equal(events.filter((e) => e.type === 'noteOff').at(-1)?.id, third.id);
});

test('upper and lower RPN negotiation handles disjoint zones, resizing, disable and range updates', () => {
  const { receiver, events, rpn, midi } = setup('auto');
  midi(0x91, 60, 100);
  assert.equal(events.length, 0);
  rpn(1, 6, 4);
  rpn(16, 6, 5);
  assert.deepEqual(
    receiver.describe().map((z) => [z.manager, z.members, z.memberRange, z.managerRange]),
    [
      [1, 4, 48, 2],
      [16, 5, 48, 2],
    ],
  );
  rpn(15, 0, 24);
  rpn(16, 0, 7);
  rpn(2, 0, 1);
  midi(0x9e, 64, 111);
  midi(0x9d, 62, 111);
  midi(0x91, 60, 111);
  midi(0xed, 127, 127);
  midi(0xef, 0, 0);
  midi(0xe1, 0, 0);
  assert.deepEqual(
    events
      .filter(
        (e) =>
          (e.type === 'noteExpression' || e.type === 'zoneExpression') &&
          e.dimension === 'pitch' &&
          e.value !== 0,
      )
      .map((e) => [e.source, e.value]),
    [
      ['mpe:hardware:upper', 24],
      ['mpe:hardware:upper', -7],
      ['mpe:hardware:lower', -1],
    ],
  );
  rpn(1, 6, 13);
  assert.equal(receiver.describe().find((z) => z.side === 'upper')?.members, 1);
  rpn(1, 6, 0);
  assert.deepEqual(
    receiver.describe().map((z) => z.side),
    ['upper'],
  );
  receiver.configure('other', { ...DEFAULT_MPE, mode: 'auto' });
  assert.deepEqual(receiver.describe(), []);
  assert.equal(setup('standard').midi(0x91, 60, 110), false);
  for (const invalid of [
    { members: 0 },
    { memberRange: 97 },
    { managerRange: -1 },
    { mode: 'off' },
  ])
    assert.throws(() => parseMpeSettings({ ...DEFAULT_MPE, ...invalid }));
});

test('production PCM isolates two finger pitches, slide and pressure, then holds and releases with the manager pedal', () => {
  const sr = 48000,
    dsp = new InstrumentDSP(sr);
  dsp.enqueue(
    {
      type: 'patch',
      instant: true,
      values: {
        mode: 'poly',
        osc1: 'sine',
        osc2: 'sine',
        mix: 0,
        tune1: 0,
        tune2: 0,
        detune: 0,
        sub: 0,
        noise: 0,
        drive: 0,
        delay: 0,
        chorus: 0,
        reverb: 0,
        lfoDepth: 0,
        filterAmount: 0,
        cutoff: 1800,
        filterType: 'lowpass',
        attack: 0.003,
        decay: 0.05,
        sustain: 1,
        volume: 0.6,
        release: 0.02,
      },
    },
    0,
  );
  let frame = 0;
  const { midi } = setup('lower', (e) => dsp.enqueue(e, frame));
  function render(frames: number) {
    const left = new Float32Array(frames),
      right = new Float32Array(frames);
    dsp.render(left, right, frame);
    frame += frames;
    assert.ok(left.every(Number.isFinite));
    return left;
  }
  function power(pcm: Float32Array, hz: number) {
    let re = 0,
      im = 0;
    for (let i = 0; i < pcm.length; i++) {
      const w = (1 - Math.cos((2 * Math.PI * i) / (pcm.length - 1))) / 2;
      const phase = (2 * Math.PI * i * hz) / sr;
      re += w * pcm[i] * Math.cos(phase);
      im += w * pcm[i] * Math.sin(phase);
    }
    return Math.hypot(re, im) / pcm.length;
  }
  midi(0x91, 60, 100);
  midi(0x92, 69, 100);
  render(9600);
  const dry = render(14400),
    c = 261.625565,
    a = 440;
  assert.ok(power(dry, c) > 0.003 && power(dry, a) > 0.003);
  midi(0xe1, 127, 127);
  midi(0xd1, 120);
  midi(0xb1, 74, 125);
  render(9600);
  const moved = render(14400);
  assert.ok(power(moved, 2 * c) > power(dry, 2 * c) * 20);
  assert.ok(power(moved, c) < power(dry, c) / 20);
  assert.ok(Math.abs(power(moved, a) / power(dry, a) - 1) < 0.02);
  const [finger, stationary] = dsp.voices;
  assert.ok(finger.pressure > 0.93 && finger.slide > 0.47);
  assert.equal(stationary.pressure, 0);
  assert.equal(stationary.slide, 0);
  assert.ok(finger.a1 < stationary.a1);
  midi(0xb0, 64, 127);
  midi(0x81, 60, 0);
  midi(0xe1, 0, 0);
  midi(0xd1, 0);
  midi(0xe0, 127, 127);
  render(12000);
  assert.ok(Math.abs(finger.freq1 * sr - 2 * c * 2 ** (2 / 12)) < 0.02);
  assert.ok(Math.abs(stationary.freq1 * sr - a * 2 ** (2 / 12)) < 0.02);
  midi(0x82, 69, 0);
  midi(0xb0, 64, 0);
  render(12000);
  assert.equal(dsp.voices.length, 0);
});

test('recorded per-note curves follow attack quantization, scoped identifiers and probability decisions', () => {
  const take = new Take('take', 0, 4, '1/16', 120);
  const base = { source: 'mpe:controller:lower', id: 'address', note: 60 };
  take.capture({ type: 'noteOn', ...base, velocity: 0.75 }, 0.18);
  take.capture(
    { type: 'noteExpression', ...base, dimension: 'slide', value: MPE_SLIDE_CENTER },
    0.18,
  );
  take.capture({ type: 'noteExpression', ...base, dimension: 'pitch', value: 3 }, 0.39);
  take.capture({ type: 'noteOff', ...base }, 0.6);
  const phrase = parsePhrase({ ...emptyPhrase(), layers: [take.layer(4)] });
  const layer = phrase.layers[0];
  assert.deepEqual(
    layer.events.map((x) => 'id' in x.event && x.event.id),
    ['n1', 'n1', 'n1', 'n1'],
  );
  assert.deepEqual(
    layer.events.map((x) => Math.round(x.beat * 100)),
    [25, 25, 46, 67],
  );
  layer.events[0].variation = { chance: 0, velocity: 0 };
  const rules = rulesForLayer(layer)!;
  assert.equal(layer.events.filter((x) => variedEvent(x.event, rules.get(x), 0)).length, 0);
  assert.throws(
    () => parsePhrase({ ...phrase, layers: [{ id: 'bad', events: layer.events.slice(1) }] }),
    /sounding note/,
  );
});

test('quantized pedal-tail gestures remain inside the sounding note for forward and backward grid moves', () => {
  for (const [on, pedal, off, point, up] of [
    [0.14, 0.21, 0.42, 0.48, 0.5],
    [0.1, 0.28, 0.31, 0.36, 0.4],
  ]) {
    const take = new Take('quantized-tail', 0, 4, '1/16', 120);
    const target = { source: 'finger', id: 'first', note: 64 };
    take.capture({ type: 'noteOn', ...target, velocity: 0.75 }, on);
    take.capture({ type: 'sustain', source: target.source, value: 1 }, pedal);
    take.capture({ type: 'noteOff', ...target }, off);
    take.capture({ type: 'noteExpression', ...target, dimension: 'pressure', value: 0.9 }, point);
    take.capture({ type: 'sustain', source: target.source, value: 0 }, up);
    const phrase = parsePhrase({ ...emptyPhrase(), layers: [take.layer(4)] });
    assert.equal(
      phrase.layers[0].events.find((x) => x.event.type === 'noteExpression')?.beat,
      point,
    );
  }
});
