import test from 'node:test';
import assert from 'node:assert/strict';
import { countTrackEffects, effectKinds, effectParameterDescriptors, findEffectChain, findTrackEffect,
  getEffectParameter, newTrackEffect, parseTrackEffects, setEffectParameter, updateTrackEffect } from '../src/studio/trackEffects';
import { EffectPhase, sampledControl, scheduleEffectParameter, type EffectSampler, type EffectPoint } from '../src/audio/effectAutomation';
import { ArrangementClock } from '../src/studio/tempoClock';
import { mixValueAt } from '../src/studio/mixAutomation';

test('nested racks round-trip with stable globally unique device and branch addresses', () => {
  const rack = newTrackEffect('rack'), nested = newTrackEffect('rack'), delay = newTrackEffect('delay');
  nested.chains[1].effects = [delay]; rack.chains[0].effects = [newTrackEffect('filter'), nested];
  const source = [rack, newTrackEffect('gate')], parsed = parseTrackEffects(JSON.parse(JSON.stringify(source)));
  assert.deepEqual(parsed, source);
  assert.equal(countTrackEffects(parsed), 5);
  assert.equal(findTrackEffect(parsed, delay.id)?.kind, 'delay');
  assert.equal(findEffectChain(parsed, nested.chains[1].id)?.effects[0].id, delay.id);
  const edited = updateTrackEffect(parsed, delay.id, e => setEffectParameter(e, 'feedback', 0.72));
  assert.equal(getEffectParameter(findTrackEffect(edited, delay.id)!, 'feedback'), 0.72);
  assert.equal(getEffectParameter(findTrackEffect(parsed, delay.id)!, 'feedback'), 0.35);
  assert.equal(findEffectChain(edited, nested.chains[1].id)?.id, nested.chains[1].id);
  const duplicate = structuredClone(rack); duplicate.chains[1].id = delay.id;
  assert.throws(() => parseTrackEffects([duplicate]), /unique/);
});

test('graphs reject cycles, duplicate identities, oversized topology and unsafe feedback before audio allocation', () => {
  const rack = newTrackEffect('rack'); rack.chains[0].effects = [rack];
  assert.throws(() => parseTrackEffects([rack]));
  const nested = newTrackEffect('rack'); let inside = nested;
  for (let i = 0; i < 4; i++) { const next = newTrackEffect('rack'); inside.chains[0].effects = [next]; inside = next; }
  assert.throws(() => parseTrackEffects([nested]), /four levels/);
  const many = newTrackEffect('rack');
  for (let i = 0; i < 8; i++) many.chains.push({ ...many.chains[0], id: 'branch-' + i, effects: [] });
  assert.throws(() => parseTrackEffects([many]), /one to eight/);
  assert.throws(() => parseTrackEffects([{ ...newTrackEffect('delay'), feedback: 1 }]), /feedback/);
  assert.throws(() => parseTrackEffects([{ ...newTrackEffect('chorus'), feedback: -1 }]), /feedback/);
  assert.throws(() => parseTrackEffects([{ ...newTrackEffect('reverb'), decay: NaN }]), /decay/);
});

test('every numeric device field has a bounded automation descriptor and unchanged defaults round-trip', () => {
  for (const kind of effectKinds) {
    const effect = newTrackEffect(kind), descriptors = effectParameterDescriptors(effect);
    assert.deepEqual(parseTrackEffects([effect])[0], effect);
    const numeric = Object.keys(effect).filter(key => typeof (effect as unknown as Record<string, unknown>)[key] === 'number').sort();
    assert.deepEqual(descriptors.map(p => p.key).sort(), numeric, kind);
    for (const definition of descriptors) {
      assert.throws(() => setEffectParameter(effect, definition.key, Infinity), /finite/);
      const updated = setEffectParameter(effect, definition.key, definition.max + 10);
      assert.equal(getEffectParameter(updated, definition.key), definition.max);
    }
  }
});

const clock = new ArrangementClock([{ beat: 0, bpm: 120 }]);
function sampler(points: EffectPoint[], base: number): EffectSampler {
  return Object.assign((_id: string, _key: string, beat: number) => mixValueAt(points, beat, base), { points: () => points });
}

test('automation preserves hold edges and incoming splice jumps without anticipating them', () => {
  const points: EffectPoint[] = [{ beat: 0, value: 0.2, curve: 'hold' },
    { beat: 1, value: 0.8, curve: 'linear' }, { beat: 2, value: 0.1, incomingValue: 0.4, curve: 'hold' }];
  const sample = sampler(points, 0), events: { type: string; value?: number; time: number }[] = [];
  const param = { cancelAndHoldAtTime: (time: number) => events.push({ type: 'cancel', time }),
    setValueAtTime: (value: number, time: number) => events.push({ type: 'set', value, time }),
    linearRampToValueAtTime: (value: number, time: number) => events.push({ type: 'ramp', value, time }) } as unknown as AudioParam;
  scheduleEffectParameter(param, clock, 0.1, 2.5, beat => beat / 2, ['mix'], 'effect', sample,
    (key, beat, side) => sampledControl(sample, 'effect', key, beat, 0, side), read => read('mix'));
  assert(events.filter(e => e.type === 'ramp' && e.time <= 0.5).every(e => e.value === 0.2));
  assert(events.some(e => e.type === 'set' && e.time === 0.5 && e.value === 0.8));
  assert(events.some(e => e.type === 'ramp' && e.time === 1 && e.value === 0.4));
  assert(events.some(e => e.type === 'set' && e.time === 1 && e.value === 0.1));
});

test('automated oscillator phase integrates frequency and cycle length, including arbitrary seeks', () => {
  const rate = sampler([{ beat: 0, value: 1, curve: 'linear' }, { beat: 4, value: 5, curve: 'hold' }], 1);
  const phase = new EffectPhase();
  for (const seconds of [0, 0.123, 1, 2, 3, 0.753]) {
    const expected = seconds <= 2 ? seconds + seconds ** 2 : 6 + (seconds - 2) * 5;
    assert(Math.abs(phase.cycles(clock, rate, 'motion', 'rate', 1, seconds * 2, seconds, false) - expected) < 1e-9);
  }
  const division = sampler([{ beat: 0, value: 1, curve: 'linear' }, { beat: 4, value: 5, curve: 'hold' }], 1);
  const sync = new EffectPhase();
  for (const beat of [0.123, 4, 2.777]) assert(Math.abs(sync.cycles(clock, division, 'motion', 'beats', 1, beat, beat / 2, true) - Math.log1p(beat)) < 1e-9);
});

test('tempo round-trip ULP errors preserve both sides of a held knot at its exact native time', () => {
  const ramp = new ArrangementClock([{ beat: 0, bpm: 100, rampTo: 160 }, { beat: 6, bpm: 160 }]);
  const beat = 1.123, seconds = ramp.secondsAt(beat), roundTrip = ramp.beatAt(seconds);
  assert(roundTrip < beat && beat - roundTrip < 1e-14, 'fixture must expose the one-ULP early tempo inverse');
  const points: EffectPoint[] = [{ beat: 0, value: 0, curve: 'hold' }, { beat, value: -12, curve: 'hold' }];
  const sample = sampler(points, 0), events: { type: string; value?: number; time: number }[] = [];
  assert.equal(sampledControl(sample, 'rack', 'output', roundTrip, 0, 'left'), 0);
  assert.equal(sampledControl(sample, 'rack', 'output', roundTrip, 0, 'right'), -12);
  const parameter = { cancelAndHoldAtTime: (time: number) => events.push({ type: 'cancel', time }),
    setValueAtTime: (value: number, time: number) => events.push({ type: 'set', value, time }),
    linearRampToValueAtTime: (value: number, time: number) => events.push({ type: 'ramp', value, time }) } as unknown as AudioParam;
  const latency = 192 / 48000;
  scheduleEffectParameter(parameter, ramp, 0, 4, beat => ramp.secondsAt(beat) + latency, ['output'], 'rack', sample,
    (key, beat, side) => sampledControl(sample, 'rack', key, beat, 0, side), read => 10 ** (read('output') / 20));
  assert(events.some(event => event.type === 'ramp' && event.time === seconds + latency && event.value === 1));
  assert(events.some(event => event.type === 'set' && event.time === seconds + latency && event.value === 10 ** (-12 / 20)));
});
