import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  decodeRecordedPCM,
  prepareRecordedBank,
  readRecordedBank,
  recordedBankReady,
} from '../src/audio/recorded';
import { SynthEngine } from '../src/audio';
import { InstrumentDSP, registerRecordedBank } from '../src/audio/instrument.js';
import { RECORDED_BANKS } from '../src/model/recorded';
import { FACTORY_PRESETS, parsePatch, makeProject, parseProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';

const patch = FACTORY_PRESETS.find((p) => p.id === 'factory-recorded-steel-session')!;
const source = 'keyboard';
const strike = (id: string, note = 60, velocity = 0.8) => ({
  type: 'noteOn',
  source,
  id,
  note,
  velocity,
});
const lift = (id: string, note = 60) => ({ type: 'noteOff', source, id, note });

function fixture(rate: number, amplitude: number, frames = 20000) {
  return {
    rate,
    pcm: Int16Array.from(
      { length: frames },
      (_, i) => amplitude * Math.sin((2 * Math.PI * 440 * i) / rate),
    ),
  };
}
const soft = fixture(24000, 3500),
  hardA = fixture(24000, 9000),
  hardB = fixture(24000, 5000);
const high = fixture(22050, 6000);
registerRecordedBank({
  id: 'test-recordings',
  zones: [
    { root: 69, lowVelocity: 1, highVelocity: 48, takes: [soft] },
    { root: 69, lowVelocity: 49, highVelocity: 127, takes: [hardA, hardB] },
    { root: 73, lowVelocity: 1, highVelocity: 127, takes: [high] },
  ],
});
function instrument(sampleRate = 48000, extra = {}) {
  const dsp = new InstrumentDSP(sampleRate);
  dsp.apply({
    type: 'patch',
    instant: true,
    values: {
      ...patch,
      recordedBank: 'test-recordings',
      trimDb: 0,
      release: 0.01,
      reverb: 0,
      ...extra,
    },
  });
  return dsp;
}
function render(dsp: InstrumentDSP, count: number, start = 0) {
  const l = new Float32Array(count),
    r = new Float32Array(count);
  dsp.render(l, r, start);
  return l;
}

test('all 48 bundled takes decode from disk once with bounded parallelism, valid pitch coverage and native sample rates', async () => {
  const [definition] = RECORDED_BANKS;
  assert.equal(definition.id, 'steel-session');
  const seen = new Set<string>();
  let active = 0,
    maxActive = 0,
    total = 0;
  const bank = await readRecordedBank(definition, async (path) => {
    assert.ok(!seen.has(path));
    seen.add(path);
    maxActive = Math.max(maxActive, ++active);
    const bytes = await readFile(new URL('../public/' + path, import.meta.url));
    --active;
    total += bytes.length;
    return bytes;
  });
  assert.equal(seen.size, 48);
  assert.equal(maxActive, 4);
  assert.ok(total < 16 * 1024 ** 2);
  assert.equal(bank.zones.length, 30);
  assert.equal(bank.zones.filter((z) => z.takes.length === 2).length, 18);
  for (const root of new Set(bank.zones.map((z) => z.root))) {
    for (let velocity = 1; velocity <= 127; velocity++)
      assert.equal(
        bank.zones.filter(
          (z) => z.root === root && z.lowVelocity <= velocity && z.highVelocity >= velocity,
        ).length,
        1,
      );
  }
  for (const z of bank.zones)
    for (const take of z.takes) {
      assert.equal(take.rate, 24000);
      assert.ok(take.pcm.length >= take.rate / 2);
      assert.ok(take.pcm.some((value) => Math.abs(value) > 512));
    }
  const bytes = await readFile(
    new URL('../public/' + definition.zones[0].files[0], import.meta.url),
  );
  assert.throws(() => decodeRecordedPCM(bytes.subarray(1)), /mono 16-bit/);
  assert.throws(() => decodeRecordedPCM(bytes.subarray(0, 60)), /mono 16-bit/);
  assert.throws(() => decodeRecordedPCM(new Uint8Array(3 * 1024 ** 2)), /mono 16-bit/);
});

test('velocity boundaries, equidistant roots and per-track round robin choose the intended recorded waveform', () => {
  const a = instrument(),
    b = instrument();
  for (const [note, velocity, expected] of [
    [70, 48, soft],
    [71, 49, hardA],
    [90, 64, high],
    [68, 127, hardB],
    [69, 126, hardA],
  ] as const) {
    a.apply(strike(String(velocity), note, velocity / 127));
    assert.equal(a.voices.at(-1).recording.take, expected);
  }
  b.apply(strike('1', 69));
  assert.equal(b.voices[0].recording.take, hardA);
  a.apply({ type: 'patch', values: { recordedBank: 'test-recordings', resonance: 1.2 } });
  assert.equal(a.voices.length, 5);
  a.apply({ type: 'patch', values: { recordedBank: null } });
  assert.equal(a.voices.length, 0);
  a.apply({ type: 'patch', values: { recordedBank: 'unknown' } });
  a.apply(strike('missing'));
  assert.equal(a.voices.length, 0);
});

test('actual output pitch follows note, bend and independent source/output sample rates; mono glide keeps the active take', () => {
  for (const rate of [44100, 48000]) {
    const dsp = instrument(rate, { mode: 'mono', glide: 0.04 });
    dsp.apply(strike('a', 69));
    const signal = render(dsp, Math.round(rate * 0.2));
    let crossings = 0;
    for (let i = 1; i < signal.length; i++) if (signal[i - 1] <= 0 && signal[i] > 0) crossings++;
    assert.ok(Math.abs(crossings / 0.2 - 440) < 8, String(crossings));
    const rec = dsp.voices[0].recording;
    dsp.apply(strike('b', 71));
    assert.equal(dsp.voices.length, 1);
    assert.equal(dsp.voices[0].recording, rec);
    dsp.apply({ type: 'bend', source, value: 1 });
    render(dsp, Math.round(rate * 0.2), signal.length);
    assert.ok(Math.abs(1200 * Math.log2(rec.step / ((24000 / rate) * 2 ** (4 / 12)))) < 1);
    dsp.apply(lift('b', 71));
    assert.equal(dsp.voices[0].note, 69);
  }
});

test('overlapping releases, pedal-up, exhaustion, and repeated-note voice stealing all settle to silence', () => {
  const dsp = instrument();
  dsp.apply(strike('a', 69));
  dsp.apply(strike('b', 69));
  render(dsp, 1024);
  dsp.apply({ type: 'sustain', source, value: 1 });
  dsp.apply(lift('a', 69));
  assert.equal(dsp.voices.filter((v) => v.held).length, 2);
  dsp.apply({ type: 'sustain', source, value: 0 });
  assert.equal(dsp.voices.filter((v) => v.held).length, 1);
  for (let i = 0; i < 80; i++) dsp.apply(strike('r' + i, 69));
  assert.ok(dsp.voices.length <= 20);
  render(dsp, 50000, 1024);
  assert.equal(dsp.voices.length, 0);
  assert.ok(render(dsp, 128, 51024).every((n) => n === 0));
  dsp.apply({ type: 'panic' });
  assert.equal(dsp.keys.length, 0);
});

test('recorded patches, including Studio-only use, round-trip in version 10; unknown bank references fail import', () => {
  assert.deepEqual(parsePatch(patch), patch);
  assert.throws(
    () => parsePatch({ ...patch, recordedBank: 'other-origin/data' }),
    /Unknown recorded/,
  );
  const make = (sound: typeof patch, studio = emptyStudio()) =>
    makeProject('Recorded', sound, emptyPhrase(), defaultMidiSettings(), undefined, studio);
  const normal = FACTORY_PRESETS[0];
  assert.equal(make(normal).version, 4);
  const studio = emptyStudio();
  studio.tracks = [newTrack('synth', 'Recorded guitar', patch)];
  for (const project of [make(patch), make(normal, studio)]) {
    assert.equal(project.version, 10);
    const saved = JSON.stringify(project);
    assert.ok(saved.length < 10000);
    assert.ok(!saved.includes('multisamples/') && !saved.includes('base64'));
    assert.deepEqual(parseProject(saved), project);
  }
});

test('a naturally exhausted mono note stays silent after the pedal lifts and when a new legato note is released', () => {
  const dsp = instrument(24000, { mode: 'mono' });
  dsp.apply(strike('first', 69));
  render(dsp, 20128);
  assert.equal(dsp.voices.length, 0);
  dsp.apply({ type: 'sustain', source, value: 0 });
  assert.equal(dsp.voices.length, 0);
  dsp.apply(strike('new', 69));
  dsp.apply(lift('new', 69));
  assert.equal(dsp.voices.filter((voice) => voice.held).length, 0);
});

test('an obsolete failed download leaves a newer preset usable; retry only prepares one shared bank per audio context', async (t) => {
  const fixture = await readFile(
    new URL('../public/' + RECORDED_BANKS[0].zones[0].files[0], import.meta.url),
  );
  // Supply tiny, valid source files so this test exercises loading states and ownership.
  const bytes = Uint8Array.from(fixture.subarray(0, 128));
  const wav = new DataView(bytes.buffer);
  wav.setUint32(4, 120, true);
  wav.setUint32(40, 84, true);
  const engine = new SynthEngine();
  let unblock!: () => void;
  const paused = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  let downloads = 0,
    mode: 'pause-and-fail' | 'fail' | 'ok' = 'pause-and-fail';
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { baseURI: 'https://instrument.test/' },
  });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));
  t.mock.method(globalThis, 'fetch', async () => {
    downloads++;
    if (mode === 'pause-and-fail') await paused;
    return mode === 'ok' ? new Response(bytes) : new Response(null, { status: 503 });
  });
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  engine.setPatch(patch);
  assert.equal(engine.recordedSoundState, 'loading');
  engine.setPatch(FACTORY_PRESETS[0]);
  unblock();
  await settle();
  assert.equal(engine.recordedSoundState, 'ready');
  assert.equal(engine.recordedSoundMessage, '');
  mode = 'fail';
  engine.setPatch(patch);
  await settle();
  assert.equal(engine.recordedSoundState, 'error');
  assert.match(engine.recordedSoundMessage, /503/);
  mode = 'ok';
  const previous = downloads;
  engine.retryRecordedSound();
  assert.equal(engine.recordedSoundState, 'loading');
  for (let i = 0; i < 50 && engine.recordedSoundState === 'loading'; i++) await settle();
  assert.equal(engine.recordedSoundState, 'ready');
  assert.equal(downloads - previous, 48);

  let registrations = 0;
  let ack = false;
  class TestNode {
    onprocessorerror?: () => void;
    readonly port = {
      onmessage: undefined as undefined | ((e: { data: string }) => void),
      postMessage: (bank: { id: string }) => {
        registrations++;
        queueMicrotask(() =>
          ack ? this.port.onmessage?.({ data: bank.id }) : this.onprocessorerror?.(),
        );
      },
      close: () => {},
    };
    disconnect() {}
  }
  Object.defineProperty(globalThis, 'AudioWorkletNode', { configurable: true, value: TestNode });
  t.after(() => Reflect.deleteProperty(globalThis, 'AudioWorkletNode'));
  const a = {} as AudioContext,
    b = {} as OfflineAudioContext;
  await assert.rejects(prepareRecordedBank(a, patch.recordedBank!), /preparation failed/);
  assert.equal(recordedBankReady(a, patch.recordedBank!), false);
  ack = true;
  const first = prepareRecordedBank(a, patch.recordedBank!);
  assert.equal(prepareRecordedBank(a, patch.recordedBank!), first);
  await Promise.all([first, prepareRecordedBank(b, patch.recordedBank!)]);
  assert.equal(registrations, 3);
  assert.ok(recordedBankReady(a, patch.recordedBank!) && recordedBankReady(b, patch.recordedBank!));
  assert.equal(downloads - previous, 48);
});
