import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveBlocks, LiveMidi } from '../src/native/live-processor.js';

test('native return aligns processed synth, dry bypass and independent backing to the audio frame', () => {
  const frames = 128,
    lead = 3,
    latency = 7;
  for (const mode of ['insert', 'bypass', 'miss']) {
    const ready: { sequence: number; pcm: ArrayBuffer }[] = [];
    let carry = new Float32Array(latency);
    const stage = new LiveBlocks(
      { frames, lead, latency, instrument: false, split: true },
      (msg: { type: string; sequence: number; packet: ArrayBuffer }) => {
        if (msg.type !== 'block' || mode === 'miss') return;
        const wet = new Float32Array(frames * 2);
        const bytes = msg.packet.slice(6);
        const pcm = new Float32Array(bytes);
        const chain = new Float32Array(frames + latency);
        chain.set(carry);
        chain.set(pcm.subarray(0, frames), latency);
        carry = chain.slice(frames);
        for (let j = 0; j < frames; j++) wet[j] = wet[frames + j] = 2 * chain[j];
        ready.push({ sequence: msg.sequence, pcm: wet.buffer });
      },
    );
    if (mode === 'bypass') stage.receive({ type: 'bypass', value: true });
    const observed: number[] = [];
    for (let k = 0; k < 10; k++) {
      for (const item of ready.splice(0)) stage.receive({ type: 'audio', ...item });
      const play = new Float32Array(frames),
        backing = new Float32Array(frames);
      if (k === 2) {
        play[17] = 0.125;
        backing[17] = 0.25;
      }
      const out = [new Float32Array(frames), new Float32Array(frames)];
      stage.process([play], out, k * frames, [backing]);
      observed.push(...out[0]);
    }
    const index = (2 + lead) * frames + 17 + latency;
    assert.equal(observed[index], mode === 'insert' ? 0.5 : 0.375, mode);
    assert.equal(observed.filter((n) => n !== 0).length, 1);
    assert.equal(stage.underruns, mode === 'miss' ? 7 : 0);
  }
});

test('native MPE allocates independent member channels, sustains, and resets all held notes', () => {
  const m = new LiveMidi(true);
  const a = { source: 'touch', id: 'a', note: 60 },
    b = { ...a, id: 'b', note: 64 };
  const start = m.event({ ...a, type: 'noteOn', velocity: 0.8 });
  assert.deepEqual(start.at(-1), [0x91, 60, 102]);
  assert.ok(start.some((x: number[]) => x[0] === 176 && x[1] === 6 && x[2] === 15));
  assert.deepEqual(m.event({ ...b, type: 'noteOn', velocity: 1 }).at(-1), [0x92, 64, 127]);
  assert.equal(
    m.event({ ...b, type: 'noteExpression', dimension: 'pitch', value: 12 })[0][0],
    0xe2,
  );
  assert.deepEqual(m.event({ ...a, type: 'noteExpression', dimension: 'slide', value: 1 }), [
    [0xb1, 74, 127],
  ]);
  m.event({ ...a, type: 'sustain', value: 1 });
  m.event({ ...a, type: 'noteOff' });
  assert.equal(m.voices.size, 2);
  m.event({ ...a, type: 'sustain', value: 0 });
  assert.equal(m.voices.size, 1);
  assert.ok(
    m.event({ source: '', type: 'panic' }).some((v: number[]) => v[0] === 178 && v[1] === 120),
  );
  assert.equal(m.voices.size, 0);
});

test('overlapping standard notes retrigger and release the shared MIDI key exactly once', () => {
  const midi = new LiveMidi(false);
  const first = { source: 'keyboard', id: 'first', note: 60, velocity: 1 };
  const second = { ...first, source: 'pads', id: 'second' };
  assert.deepEqual(midi.event({ ...first, type: 'noteOn' }), [[144, 60, 127]]);
  assert.deepEqual(midi.event({ ...second, type: 'noteOn' }), [
    [128, 60, 0],
    [144, 60, 127],
  ]);
  assert.deepEqual(midi.event({ ...first, type: 'noteOff' }), []);
  assert.deepEqual(midi.event({ ...second, type: 'noteOff' }), [[128, 60, 0]]);
  assert.equal(midi.voices.size, 0);
});

test('disconnecting one standard input leaves another player holding the same key', () => {
  const midi = new LiveMidi(false);
  const a = { source: 'one', type: 'noteOn', id: 'a', note: 65, velocity: 1 };
  midi.event(a);
  midi.event({ ...a, source: 'two', id: 'b' });
  midi.event({ type: 'sustain', source: 'one', value: 1 });
  assert.deepEqual(midi.event({ type: 'clearSource', source: 'one' }), [[176, 64, 0]]);
  assert.deepEqual(midi.event({ ...a, type: 'noteOff', source: 'two', id: 'b' }), [[128, 65, 0]]);
});
