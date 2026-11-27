import test from 'node:test';
import assert from 'node:assert/strict';
import { InstrumentDSP } from '../src/audio/instrument.js';
import { encodeWav } from '../src/audio/wav';
import { FACTORY_PRESETS } from '../src/model';

const sr = 48000;
function rig(patch: Record<string, unknown> = {}) {
  let end = 0;
  const dsp = new InstrumentDSP(sr);
  dsp.enqueue({ type: 'patch', values: { ...FACTORY_PRESETS[0], ...patch }, instant: true }, 0);
  const send = (event: object, after = 0) => dsp.enqueue({ source: 'A', ...event }, end + after);
  const on = (id: string, note = 60, after = 0, source = 'A') =>
    send({ type: 'noteOn', id, note, velocity: 0.84, source }, after);
  const off = (id: string, after = 0, source = 'A') =>
    send({ type: 'noteOff', id, note: 60, source }, after);
  function render(length: number) {
    const l = new Float32Array(length),
      r = new Float32Array(length);
    dsp.render(l, r, end);
    end += length;
    assert.ok(l.every(Number.isFinite) && r.every(Number.isFinite), 'finite stereo output');
    return l;
  }
  return { dsp, send, on, off, render };
}
const peak = (a: Float32Array) => a.reduce((maximum, x) => Math.max(maximum, Math.abs(x)), 0);

test('scheduled chord starts on its audio frame; sustain retains repeated note identities', () => {
  const s = rig({ attack: 0.001, release: 0.012 });
  s.on('first', 60, 256);
  s.on('repeated', 60, 300);
  s.on('third', 67, 256);
  assert.equal(peak(s.render(256)), 0);
  assert.ok(peak(s.render(1024)) > 0.01);
  s.send({ type: 'sustain', value: 1 });
  s.off('first');
  s.off('third');
  s.render(1024);
  assert.equal(s.dsp.voices.filter((v: { held: boolean }) => v.held).length, 3);
  s.send({ type: 'sustain', value: 0 });
  s.render(1024);
  assert.deepEqual(
    s.dsp.visualVoices().map((v: { id: string }) => v.id),
    ['repeated'],
  );
  s.off('repeated');
  s.render(1024);
  assert.equal(s.dsp.voices.length, 0);
});

test('mono legato retains envelope and returns to a held previous key with glide', () => {
  const s = rig({ mode: 'mono', release: 0.006 });
  s.on('lower', 48);
  s.render(2400);
  const voice = s.dsp.voices[0],
    previous = voice.amp;
  s.on('upper', 60);
  s.render(64);
  assert.equal(voice.id, 'upper');
  assert.ok(voice.amp >= previous);
  assert.ok(voice.freq > 130 && voice.freq < 262);
  s.off('upper');
  s.render(128);
  assert.equal(voice.id, 'lower');
  s.off('lower');
  s.render(1000);
  assert.equal(s.dsp.voices.length, 0);
});

test('source cancellation kills queued attacks and controls while another source remains held', () => {
  const s = rig();
  s.on('a');
  s.on('live', 64, 0, 'B');
  s.on('future', 70, 80);
  s.send({ type: 'patch', values: { volume: 0.001 } }, 80);
  s.send({ type: 'clearSource' }, 24);
  s.render(2400);
  assert.deepEqual(
    s.dsp.visualVoices().map((v: { id: string }) => v.id),
    ['live'],
  );
  assert.ok(s.dsp.target.volume > 0.1);
  s.send({ type: 'panic' });
  s.render(512);
  assert.equal(s.dsp.voices.length, 0);
});

test('rapid retriggers and stealing are bounded; release of a stolen note preserves later attacks', () => {
  const s = rig({ release: 0.006 });
  for (let i = 0; i < 60; i++) s.on(String(i), 48 + (i % 24));
  s.render(128);
  assert.ok(s.dsp.voices.length <= 20);
  assert.equal(s.dsp.voices.filter((v: { held: boolean }) => v.held).length, 16);
  for (let i = 0; i < 59; i++) s.off(String(i), i * 4);
  s.render(1000);
  assert.deepEqual(
    s.dsp.visualVoices().map((v: { id: string }) => v.id),
    ['59'],
  );
  s.off('59');
  s.render(1000);
  assert.equal(s.dsp.voices.length, 0);
});

test('every factory patch produces non-silent finite stereo audio and note releases complete', () => {
  for (const patch of FACTORY_PRESETS) {
    const s = rig({ ...patch });
    s.on('key', 64);
    const level = peak(s.render(sr / 2));
    assert.ok(level > 0.004 && level < 1, patch.name + ' peak ' + level);
    s.off('key');
    s.render(Math.ceil(sr * (patch.release + 0.05)));
    assert.equal(s.dsp.voices.length, 0, patch.name);
  }
});

test('stereo WAV header and integer extrema match the actual PCM rate and frame count', async () => {
  const pcm = new Int16Array([-32768, 32767, -512, 512]);
  const blob = encodeWav([pcm.buffer], 44100),
    bytes = await blob.arrayBuffer(),
    v = new DataView(bytes);
  assert.equal(blob.type, 'audio/wav');
  assert.equal(blob.size, 52);
  assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), 'RIFF');
  assert.equal(v.getUint32(4, true), 44);
  assert.equal(v.getUint16(20, true), 1);
  assert.equal(v.getUint16(22, true), 2);
  assert.equal(v.getUint32(24, true), 44100);
  assert.equal(v.getUint32(28, true), 176400);
  assert.equal(v.getUint32(40, true), 8);
  assert.deepEqual([...new Int16Array(bytes.slice(44))], [...pcm]);
  assert.throws(() => encodeWav([], 48000));
});

test('44.1 kHz and high-rate devices keep delay taps integral before the first patch arrives', () => {
  for (const rate of [44100, 48000, 88200, 96000]) {
    const dsp = new InstrumentDSP(rate),
      l = new Float32Array(2048),
      r = new Float32Array(2048);
    dsp.enqueue({ type: 'patch', values: FACTORY_PRESETS[0], instant: true }, 512);
    dsp.enqueue({ type: 'noteOn', id: 'a', source: 'korg', note: 64, velocity: 1 }, 768);
    dsp.render(l, r, 0);
    assert.ok(l.every(Number.isFinite) && r.every(Number.isFinite), String(rate));
    assert.ok(peak(l) > 0.001, String(rate));
  }
});

test('bend, poly pressure and modulation affect their own source; scheduled macro changes land at the event', () => {
  const s = rig({ attack: 0.001, lfoTarget: 'amp', lfoDepth: 0 });
  s.on('first', 60);
  s.on('external', 60, 0, 'B');
  s.render(4096);
  s.send({ type: 'bend', value: 1 });
  s.send({ type: 'mod', value: 1 });
  s.send({ type: 'pressure', value: 0.8, note: 60 });
  s.send({ type: 'patch', values: { cutoff: 6700 } }, 900);
  s.render(899);
  assert.notEqual(s.dsp.target.cutoff, 6700);
  s.render(2000);
  const [v, other] = s.dsp.voices;
  assert.ok(v.freq1 > other.freq1 * 1.11);
  assert.equal(v.keyPressure, 0.8);
  assert.equal(other.keyPressure, 0);
  assert.ok(v.gain < other.gain);
  assert.equal(s.dsp.target.cutoff, 6700);
  assert.ok(s.dsp.p.cutoff > 5000 && s.dsp.p.cutoff < 6700, 'continuous control slew');
});

test('panic fades the last sample over 4ms, clears sustain, and silences existing effects', () => {
  const s = rig({ reverb: 1, delay: 1, chorus: 1, attack: 0.001 });
  s.on('note');
  s.send({ type: 'sustain', value: 1 });
  s.render(sr / 2);
  s.send({ type: 'panic' });
  s.render(256);
  assert.equal(peak(s.render(sr / 2)), 0);
  assert.equal(s.dsp.sources.size, 0);
});
