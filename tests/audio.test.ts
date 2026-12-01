import { installRecordedProgram } from './preset-levels';
import test from 'node:test';
import assert from 'node:assert/strict';
import { InstrumentDSP } from '../src/audio/instrument.js';
import { encodeWav } from '../src/audio/wav';
import { SynthEngine } from '../src/audio';
import { FACTORY_PRESETS, ORIGINAL_PRESETS, getPresetInfo } from '../src/model';
import { installLatencyCalibration } from './audio-latency-fixture';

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

test('original programs and a representative from each additional sound pack release cleanly at 48 kHz', () => {
  const measuredPacks = new Set<string>(['Originals']);
  const representatives = FACTORY_PRESETS.filter(p => {
    const pack = getPresetInfo(p.id)!.pack;
    if (measuredPacks.has(pack)) return false;
    measuredPacks.add(pack);
    return true;
  });
  for (const patch of [...ORIGINAL_PRESETS,...representatives]) {
    installRecordedProgram(patch);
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
  assert.equal(v.key.pressure, 0.8);
  assert.equal(other.key.pressure, 0);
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

test('an already-bent wheel sets the attack pitch on the first sample; ongoing pressure slews', () => {
  const s = rig({ detune: 0, lfoDepth: 0, bendRange: 12 });
  s.send({ type: 'bend', value: -1 });
  s.on('bent', 69);
  s.render(1);
  const voice = s.dsp.voices[0];
  assert.ok(Math.abs(voice.freq1 * sr - 220) < 0.001);
  s.send({ type: 'pressure', note: 69, value: 1 });
  s.render(16);
  assert.ok(voice.pressure > 0 && voice.pressure < 0.1);
  s.render(sr / 10);
  assert.ok(voice.pressure > 0.99);
  s.on('unison', 69);
  s.on('other input', 69, 0, 'B');
  s.render(1);
  assert.equal(s.dsp.voices[1].pressure, 1);
  assert.equal(s.dsp.voices[2].pressure, 0);
});

test('mono pedal holds the sounding note while physically-held keys and their pressure retain priority', () => {
  const s = rig({ mode: 'mono' });
  s.on('older', 60);
  s.send({ type: 'pressure', note: 60, value: 0.8 });
  s.render(128);
  s.send({ type: 'sustain', value: 1 });
  s.on('later', 67);
  s.send({ type: 'pressure', note: 60, value: 0.3 });
  s.render(128);
  s.off('later');
  s.render(128);
  const voice = s.dsp.voices.find((v) => v.held);
  assert.equal(voice.id, 'older');
  assert.equal(voice.key.pressure, 0.3);
  s.off('older');
  s.render(128);
  assert.equal(voice.id, 'older');
  assert.equal(voice.held, true);
  s.send({ type: 'sustain', value: 0 });
  s.render(128);
  assert.equal(voice.held, false);
});

test('a Poly/Mono/Poly switch preserves held notes, pedal state, and independent source ownership', () => {
  const s = rig();
  s.on('pedal', 55);
  s.send({ type: 'sustain', value: 1 });
  s.off('pedal');
  s.on('lead', 69, 0, 'B');
  s.render(256);
  const lead = s.dsp.voices.find((v) => v.id === 'lead');
  s.send({ type: 'patch', values: { mode: 'mono' } });
  s.render(512);
  assert.deepEqual(
    s.dsp.voices.filter((v) => v.held),
    [lead],
  );
  s.send({ type: 'patch', values: { mode: 'poly' } });
  s.render(512);
  assert.deepEqual(
    s.dsp.voices
      .filter((v) => v.held)
      .map((v) => v.id)
      .sort(),
    ['lead', 'pedal'],
  );
  s.send({ type: 'sustain', value: 0 });
  s.render(128);
  assert.deepEqual(
    s.dsp.voices.filter((v) => v.held),
    [lead],
  );
  s.off('lead', 0, 'B');
  s.render(128);
  assert.equal(
    s.dsp.voices.some((v) => v.held),
    false,
  );
});

test('overflow reclaims a pedal-only note before a longer-held physical key', () => {
  const s = rig();
  for (let n = 0; n < 16; n++) s.on(String(n), 48 + n);
  s.send({ type: 'sustain', value: 1 });
  s.off('7');
  s.on('next', 72);
  s.render(256);
  const held = s.dsp.voices.filter((v) => v.held).map((v) => v.id);
  assert.equal(held.length, 16);
  assert.ok(held.includes('0') && held.includes('next') && !held.includes('7'));
});

test('panic cancels queued performance automation while retaining explicit sound and clock edits', () => {
  const s = rig();
  s.dsp.enqueue({ type: 'patch', values: { cutoff: 730 } }, 0);
  s.dsp.enqueue({ type: 'tempo', value: 143 }, 0);
  s.on('scheduled', 64, 500);
  s.send({ type: 'patch', values: { cutoff: 2500 } }, 500);
  s.send({ type: 'panic' });
  s.render(1024);
  assert.equal(s.dsp.target.cutoff, 730);
  assert.equal(s.dsp.bpm, 143);
  assert.equal(s.dsp.voices.length, 0);
});

test('renderer shutdown drains the final partial capture block and uses the take’s original sample rate', async (t) => {
  installLatencyCalibration(t);
  // Model the async worklet message boundary. The only PCM block arrives in
  // response to "stop", after disposal has started tearing down the graph.
  const pcm = new Int16Array([1, -2, 13, -14]);
  let drainCount = 0;
  class TestNode {
    threshold = { value: 0 };
    knee = { value: 0 };
    ratio = { value: 0 };
    attack = { value: 0 };
    release = { value: 0 };
    connect(n: TestNode) {
      return n;
    }
    disconnect() {}
  }
  class Worklet extends TestNode {
    port = {
      onmessage: null as null | ((m: { data: unknown }) => void),
      close() {},
      postMessage: (message: { type?: string; id: number }) => {
        if (message.type !== 'stop') return;
        drainCount++;
        queueMicrotask(() => {
          this.port.onmessage?.({ data: { type: 'pcm', id: message.id, data: pcm.buffer } });
          this.port.onmessage?.({ data: { type: 'end', id: message.id } });
        });
      },
    };
  }
  class Context {
    audioWorklet = { addModule: async () => {} };
    state = 'running';
    sampleRate = 44100;
    currentTime = 1;
    destination = new TestNode();
    resume = async () => {};
    close = async () => {
      this.state = 'closed';
    };
    createGain = () => new TestNode();
    createAnalyser = () => new TestNode();
    createDynamicsCompressor = () => new TestNode();
    createWaveShaper = () => new TestNode();
  }
  function install(name: string, value: unknown) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  install('window', { isSecureContext: true, AudioContext: Context });
  install('AudioContext', Context);
  install('AudioWorkletNode', Worklet);
  const engine = new SynthEngine();
  let saved: Blob | undefined;
  engine.onRecordingLimit = (blob) => {
    saved = blob;
  };
  await engine.start();
  engine.startRecording();
  await engine.dispose();
  assert.equal(drainCount, 1);
  assert.ok(saved);
  const bytes = await saved.arrayBuffer();
  assert.equal(new DataView(bytes).getUint32(24, true), 44100);
  assert.deepEqual([...new Int16Array(bytes.slice(44))], [...pcm]);

  // A pending explicit export owns the blob. Shutdown should not duplicate it
  // or send a second stop to the recorder.
  saved = undefined;
  await engine.start();
  engine.startRecording();
  const exporting = engine.stopRecording();
  await engine.dispose();
  assert.equal((await exporting).size, bytes.byteLength);
  assert.equal(drainCount, 2);
  assert.equal(saved, undefined);
});
