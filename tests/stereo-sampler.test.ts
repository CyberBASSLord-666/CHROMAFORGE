import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { InstrumentDSP, registerRecordedBank } from '../src/audio/instrument.js';
import {
  loadRecordedBank, prepareRecordedBank, recordedBankReady, decodeRecordedPCM,
} from '../src/audio/recorded';
import {
  applyUserInstrument, parseUserInstrument, userInstrumentId, decodeUserSample,
  importUserSample, usesStereoSampler, userSampleBytes, USER_SAMPLE_BYTES,
  USER_INSTRUMENT_BYTES, type UserInstrument, type UserSample, type UserZone,
} from '../src/model/userInstrument';
import { FACTORY_PRESETS, makeProject, parseProject, exportProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { instrumentFile, readInstrumentFile } from '../src/design/instrumentFiles';
import { encodeBank, readBank } from '../src/design/presetBank';
import { replaceMappedSample } from '../src/design/sampleCollection';
import { exportSfz, importSfz } from '../src/design/sfz';
import { RECORDED_BANKS } from '../src/model/recorded';

const zone = (id: string, extra: Partial<UserZone> = {}): UserZone => ({
  root: 60, lowKey: 0, highKey: 127, lowVelocity: 1, highVelocity: 127,
  sampleIds: [id], ...extra,
});
function tone(id: string, frequency = 193, channels: 1 | 2 = 1, frames = 4096,
  rightMode: 'opposite' | 'silent' | 'independent' = 'opposite'): UserSample {
  const bytes = Buffer.alloc(frames * channels * 2);
  for (let i = 0; i < frames; i++) {
    const left = Math.round(12000 * Math.sin(2 * Math.PI * frequency * i / 24000));
    bytes.writeInt16LE(left, i * channels * 2);
    if (channels === 2) bytes.writeInt16LE(rightMode === 'silent' ? 0 : rightMode === 'opposite' ? -left
      : Math.round(7000 * Math.sin(2 * Math.PI * 311 * i / 24000)), i * 4 + 2);
  }
  return { id, name: id + '.wav', rate: 24000, frames,
    ...(channels === 2 ? { channels: 2 as const } : {}), pcm: bytes.toString('base64') };
}
const bankOf = (samples: UserSample[], zones = samples.map(s => zone(s.id))): UserInstrument =>
  parseUserInstrument({ name: 'Stereo fixture', samples, zones });
const dry = {
  ...FACTORY_PRESETS[0], attack: .004, decay: .1, sustain: .8, release: .3,
  filterType: 'bandpass' as const, cutoff: 1900, resonance: .8, filterAmount: .17,
  lfoDepth: 0, delay: 0, reverb: 0, chorus: 0, drive: 0, noise: 0,
};
const on = (id = 'one', note = 60) => ({ type: 'noteOn', source: 'stereo-test', id, note, velocity: .78 });
const off = (id = 'one', note = 60) => ({ type: 'noteOff', source: 'stereo-test', id, note });
function render(dsp: InstrumentDSP, frames: number, start = 0, block = frames) {
  const left = new Float32Array(frames), right = new Float32Array(frames);
  for (let i = 0; i < frames; i += block)
    dsp.render(left.subarray(i, Math.min(i + block, frames)), right.subarray(i, Math.min(i + block, frames)), start + i);
  return [left, right] as const;
}
async function prepared(bank: UserInstrument, extra = {}, rate = 24000) {
  const patch = applyUserInstrument({ ...dry, ...extra }, bank);
  registerRecordedBank(await loadRecordedBank(patch.recordedBank!, bank));
  const dsp = new InstrumentDSP(rate);
  dsp.apply({ type: 'patch', values: patch, instant: true });
  return { dsp, patch };
}
const digest = (channels: readonly Float32Array[]) => {
  const hash = createHash('sha256');
  channels.forEach(channel => hash.update(Buffer.from(channel.buffer, channel.byteOffset, channel.byteLength)));
  return hash.digest('hex');
};
const peak = (a: Float32Array) => a.reduce((p, x) => Math.max(p, Math.abs(x)), 0);

function wav(channels: 1 | 2, frames = 128, bits = 16, float = false) {
  const stride = channels * bits / 8, bytes = Buffer.alloc(44 + frames * stride);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(float ? 3 : 1, 20); bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(24000, 24); bytes.writeUInt32LE(24000 * stride, 28);
  bytes.writeUInt16LE(stride, 32); bytes.writeUInt16LE(bits, 34); bytes.write('data', 36);
  bytes.writeUInt32LE(frames * stride, 40);
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels; c++) {
    const at = 44 + i * stride + c * bits / 8, value = (c ? -1 : 1) * ((i % 31) + 1) / 128;
    if (float) bytes.writeFloatLE(value, at); else bytes.writeInt16LE(value * 32768, at);
  }
  return new File([bytes], 'Stereo_C4.wav', { type: 'audio/wav' });
}

test('legacy mono source IDs, bank identities and rendered PCM remain bit exact for one and two layers', async () => {
  const goldens = [
    ['user-sample-12508b4f57b410ce4064a72b0bdfdbb159ad6e944db99585fc76b6ee6577a0d7',
      '09ebcbae0d97832b6b7787d819253a1a75ccc6d715d20387f28d3e53faf5b2cb'],
    ['user-sample-aaf0dddd47e663c6dadfd817966868413c966756ff03278094f8c77da3576e48',
      'e4222fc24ab8904ee91995bb453dfb9df15c16308f432afdaa98d41b0a12cebc'],
  ];
  for (const layers of [1, 2]) {
    const bank = parseUserInstrument({ name: 'Legacy mono ' + layers,
      samples: [tone('one', 193), tone('two', 311)],
      zones: [zone('one', { start: .02, end: .95, loop: true, loopStart: .2, loopEnd: .7, gainDb: -3 }),
        ...(layers === 2 ? [zone('two', { layer: 2, gainDb: -8 })] : [])] });
    assert.deepEqual(bank.samples.map(s => s.id), ['one', 'two']);
    assert.equal(userInstrumentId(bank), goldens[layers - 1][0]);
    const explicitMono = parseUserInstrument({ ...bank, samples: bank.samples.map(s => ({ ...s, channels: 1 })) });
    assert.equal(userInstrumentId(explicitMono), userInstrumentId(bank));
    assert.ok(explicitMono.samples.every(s => !Object.hasOwn(s, 'channels')));
    const { dsp, patch } = await prepared(bank);
    // These hashes were captured before the stereo implementation was introduced.
    dsp.enqueue({ type: 'patch', values: patch, instant: true }, 0);
    dsp.enqueue({ type: 'noteOn', source: 'mono-golden', id: 'one', note: 63, velocity: .78 }, 0);
    dsp.enqueue({ type: 'sustain', source: 'mono-golden', value: 1 }, 1000);
    dsp.enqueue({ type: 'noteOff', source: 'mono-golden', id: 'one', note: 63 }, 2000);
    dsp.enqueue({ type: 'sustain', source: 'mono-golden', value: 0 }, 5000);
    assert.equal(digest(render(dsp, 16000)), goldens[layers - 1][1]);
  }
});

test('stereo WAV import preserves each PCM plane at its native rate; downmix is explicit and float conversion is bounded', async () => {
  for (const file of [wav(2), wav(2, 128, 32, true)]) {
    const sample = await importUserSample(file), decoded = decodeUserSample(sample);
    assert.equal(sample.channels, 2); assert.equal(sample.rate, 24000);
    assert.equal(sample.frames, 128); assert.equal(userSampleBytes(sample), 512);
    for (let i = 0; i < sample.frames; i++) {
      assert.equal(decoded.pcm[i], ((i % 31) + 1) * 256);
      assert.equal(decoded.right![i], -decoded.pcm[i]);
    }
    const mono = await importUserSample(file, 'mono');
    assert.equal(mono.channels, undefined); assert.equal(userSampleBytes(mono), 256);
    assert.ok(decodeUserSample(mono).pcm.every(n => n === 0));
  }
  const mono = await importUserSample(wav(1));
  assert.equal(mono.channels, undefined); assert.equal(decodeUserSample(mono).right, undefined);
});

test('stereo parsing, direct imports and mapped replacements count both channels without lifting PCM budgets', async () => {
  const sample = tone('wide', 193, 2);
  for (const channels of [0, 3, 1.5, '2', null])
    assert.throws(() => bankOf([{ ...sample, channels } as UserSample]), /channel/);
  assert.throws(() => bankOf([{ ...sample, frames: sample.frames + 1 }]), /sample data/);
  assert.throws(() => bankOf([{ ...sample, channels: undefined }]), /sample data/);
  const frames = USER_SAMPLE_BYTES / 4;
  const full = { ...sample, frames, pcm: Buffer.alloc(USER_SAMPLE_BYTES).toString('base64') };
  const maximum = bankOf([full, { ...full, id: 'other' }]);
  assert.equal(maximum.samples.reduce((n, s) => n + userSampleBytes(s), 0), USER_INSTRUMENT_BYTES);
  assert.throws(() => bankOf([full, { ...full, id: 'other' }, tone('extra')]), /4 MiB/);
  assert.throws(() => bankOf([{ ...full, frames: frames + 1 }]), /frame count/);
  await assert.rejects(importUserSample(wav(2, frames + 1)), /2 MiB/);
  assert.equal((await importUserSample(wav(2, frames + 1), 'mono')).frames, frames + 1);
  const small = bankOf([tone('a'), { ...full, id: 'b' }]);
  const replacement = replaceMappedSample(small, 'a', full);
  assert.equal(replacement.samples[0].channels, 2);
  assert.equal(replacement.samples[0].id, 'a');
  assert.equal(replacement.zones, small.zones);
  const withExtra = bankOf([...small.samples, tone('extra')]);
  assert.throws(() => replaceMappedSample(withExtra, 'a', full), /budget/);
  assert.equal(usesStereoSampler(maximum), true);
  assert.equal(usesStereoSampler(bankOf([tone('mono')])), false);
});

test('opposite stereo planes remain audible and opposite; an empty right plane never receives left filter history', async () => {
  for (const mode of ['opposite', 'silent'] as const) {
    const bank = bankOf([tone('stereo-' + mode, 193, 2, 4096, mode)]);
    const { dsp } = await prepared(bank);
    dsp.apply(on()); const [left, right] = render(dsp, 3000);
    assert.ok(peak(left) > .001);
    if (mode === 'opposite') {
      assert.ok(peak(right) > .001);
      for (let i = 0; i < left.length; i++) assert.ok(Math.abs(left[i] + right[i]) < 1e-12);
    } else assert.ok(right.every(x => x === 0));
    assert.equal(dsp.voices[0].recording.position, 3000);
  }
});

test('mixed mono and stereo layers equal their independently filtered sum without narrowing the stereo image', async () => {
  const samples = [tone('stereo', 193, 2, 4096, 'independent'), tone('mono', 311)];
  const zones = [zone('stereo', { gainDb: -10 }), zone('mono', { layer: 2, gainDb: -12 })];
  const together = await prepared(bankOf(samples, zones));
  const a = await prepared(bankOf([samples[0]], [zones[0]]));
  const b = await prepared(bankOf([samples[1]], [zones[1]]));
  for (const { dsp } of [together, a, b]) dsp.apply(on('mixed', 63));
  const outputs = [together, a, b].map(({ dsp }) => render(dsp, 3000));
  for (let c = 0; c < 2; c++) for (let i = 0; i < 3000; i++)
    assert.ok(Math.abs(outputs[0][c][i] - outputs[1][c][i] - outputs[2][c][i]) < 2e-8);
  const voice = together.dsp.voices[0];
  assert.equal(voice.recordingLayers.length, 2);
  assert.equal(voice.recordingLayers[0].position, voice.recordingLayers[1].position);
});

test('stereo loops share a cursor, pedal release exits sustain loops, continuous loops respect envelopes, and MPE changes pitch', async () => {
  for (const loopMode of [undefined, 'continuous'] as const) {
    const bank = bankOf([tone('loop', 193, 2)], [zone('loop', {
      loop: true, start: .02, end: .95, loopStart: .2, loopEnd: .7, loopMode,
    })]);
    const { dsp } = await prepared(bank, { release: .05 });
    dsp.apply(on()); dsp.apply({ type: 'sustain', source: 'stereo-test', value: 1 });
    render(dsp, 3000); dsp.apply(off()); render(dsp, 3000, 3000);
    assert.equal(dsp.voices[0].held, true);
    const voice = dsp.voices[0], source = voice.recording;
    assert.ok(source.position >= source.loopStart && source.position < source.loopEnd + source.step);
    dsp.apply({ type: 'noteExpression', source: 'stereo-test', id: 'one', note: 60, dimension: 'pitch', value: 12 });
    render(dsp, 4000, 6000);
    assert.ok(Math.abs(source.step - 2) < .002, String(source.step));
    dsp.apply({ type: 'sustain', source: 'stereo-test', value: 0 });
    const tail = render(dsp, 5000, 10000);
    assert.equal(dsp.voices.length, 0);
    assert.ok(tail[0].subarray(3000).every(x => x === 0));
    assert.ok(tail[1].subarray(3000).every(x => x === 0));
  }
});

test('stereo round robins, loop release and expression are exactly independent of render block boundaries', async () => {
  const bank = bankOf([tone('a', 193, 2), tone('b', 311, 2, 4096, 'independent')],
    [zone('a', { sampleIds: ['a', 'b'], loop: true })]);
  const full = await prepared(bank), blocked = await prepared(bank);
  for (const { dsp } of [full, blocked]) {
    dsp.enqueue(on('first', 60), 37); dsp.enqueue(on('second', 67), 311);
    dsp.enqueue({ type: 'noteExpression', source: 'stereo-test', id: 'first', note: 60, dimension: 'pitch', value: 3 }, 607);
    dsp.enqueue({ type: 'noteExpression', source: 'stereo-test', id: 'second', note: 67, dimension: 'pressure', value: .6 }, 929);
    dsp.enqueue({ type: 'sustain', source: 'stereo-test', value: 1 }, 1501);
    dsp.enqueue(off('first', 60), 1927); dsp.enqueue(off('second', 67), 2251);
    dsp.enqueue({ type: 'sustain', source: 'stereo-test', value: 0 }, 4003);
  }
  const whole = render(full.dsp, 16000), quanta = render(blocked.dsp, 16000, 0, 128);
  assert.equal(digest(whole), digest(quanta));
  assert.ok(whole.every(c => c.every(Number.isFinite)));
  assert.ok(peak(whole[0]) > .001 && peak(whole[1]) > .001);
});

test('native instrument v3, preset bank v4 and format18 main or Studio-only projects retain every channel and share one pool', async () => {
  const bank = bankOf([tone('a', 193, 2), tone('b', 311)], [zone('a'), zone('b', { layer: 2 })]);
  const patch = applyUserInstrument(dry, bank);
  const file = instrumentFile(bank);
  assert.equal(JSON.parse(await file.text()).version, 3);
  const reopened = await readInstrumentFile(file);
  assert.deepEqual(reopened, bank); assert.equal(userInstrumentId(reopened), userInstrumentId(bank));
  const presets = [patch, { ...patch, id: 'user-stereo-second', name: 'Stereo second', release: .8 }];
  const encoded = encodeBank(presets), disk = JSON.parse(await encoded.text());
  assert.equal(disk.version, 4); assert.equal(disk.sampleInstruments.length, 1);
  const restored = await readBank(encoded);
  assert.deepEqual(restored, presets);
  assert.equal(restored[0].userInstrument, restored[1].userInstrument);
  const mono = bankOf([tone('mono')]);
  assert.equal(JSON.parse(await instrumentFile(mono).text()).version, 1);
  assert.equal(JSON.parse(await encodeBank([applyUserInstrument(dry, mono)]).text()).version, 2);
  const mainOnly = makeProject('Stereo main only', patch, emptyPhrase(), defaultMidiSettings());
  assert.equal(mainOnly.version, 18);
  assert.deepEqual(parseProject(exportProject(mainOnly)), mainOnly);
  for (const mainStereo of [true, false]) {
    const studio = emptyStudio();
    studio.tracks = [newTrack('synth', 'Stereo track', patch), newTrack('synth', 'Shared stereo track', patch)];
    const project = makeProject('Stereo', mainStereo ? patch : FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings(), undefined, studio);
    assert.equal(project.version, 18);
    const json = exportProject(project), wire = JSON.parse(json), round = parseProject(json);
    assert.equal(wire.sampleInstruments.length, 1); assert.deepEqual(round, project);
    assert.equal(round.studio.tracks[0].patch.userInstrument, round.studio.tracks[1].patch.userInstrument);
    if (mainStereo) assert.equal(round.patch.userInstrument, round.studio.tracks[0].patch.userInstrument);
    assert.deepEqual(decodeUserSample(round.studio.tracks[0].patch.userInstrument!.samples[0]), decodeUserSample(bank.samples[0]));
  }
  assert.equal(makeProject('Mono', applyUserInstrument(dry, mono), emptyPhrase(), defaultMidiSettings()).version, 11);
});

test('stereo SFZ ZIP exchange writes two-channel WAV headers and roundtrips exact PCM and loop geometry', async () => {
  const bank = bankOf([tone('wide', 193, 2)], [zone('wide', {
    layer: 3, loop: true, loopMode: 'continuous', start: .125, end: .875, loopStart: .25, loopEnd: .625, gainDb: -5,
  })]);
  const zip = unzipSync(new Uint8Array(await exportSfz(bank).arrayBuffer()));
  const files = Object.entries(zip).map(([name, bytes]) => new File([Uint8Array.from(bytes)], name));
  const wavFile = files.find(f => f.name.endsWith('.wav'))!, view = new DataView(await wavFile.arrayBuffer());
  assert.equal(view.getUint16(22, true), 2); assert.equal(view.getUint16(32, true), 4);
  assert.equal(view.getUint32(28, true), 96000);
  const restored = await importSfz(files.find(f => f.name.endsWith('.sfz'))!, [wavFile]);
  assert.equal(restored.samples[0].channels, 2); assert.equal(restored.samples[0].pcm, bank.samples[0].pcm);
  assert.deepEqual({ ...restored.zones[0], sampleIds: [] }, { ...bank.zones[0], sampleIds: [] });
});

test('repeated context preparation transfers each stereo plane once per bank without detaching reusable source PCM', async (t) => {
  const bank = bankOf([tone('stereo', 193, 2), tone('mono', 311)],
    [zone('stereo'), zone('stereo', { layer: 2 }), zone('mono', { layer: 3 })]);
  const id = userInstrumentId(bank), loaded = await loadRecordedBank(id, bank);
  const original = loaded.zones[0].takes[0], reference = original.pcm.slice(), rightReference = original.right!.slice();
  const registrations: { context: BaseAudioContext; planes: number; bytes: number; shared: boolean }[] = [];
  class TestNode {
    context: BaseAudioContext;
    onprocessorerror: (() => void) | null = null;
    constructor(context: BaseAudioContext) { this.context = context; }
    readonly port = {
      onmessage: null as null | ((event: { data: string }) => void),
      postMessage: (message: typeof loaded, transfers: ArrayBuffer[]) => {
        const copy = structuredClone(message, { transfer: transfers });
        registrations.push({ context: this.context, planes: transfers.length,
          bytes: copy.zones[0].takes[0].pcm.byteLength + copy.zones[0].takes[0].right!.byteLength + copy.zones[2].takes[0].pcm.byteLength,
          shared: copy.zones[0].takes[0] === copy.zones[1].takes[0] });
        assert.ok(transfers.every(buffer => buffer.byteLength === 0));
        assert.deepEqual(copy.zones[0].takes[0].pcm, reference);
        assert.deepEqual(copy.zones[0].takes[0].right, rightReference);
        queueMicrotask(() => this.port.onmessage?.({ data: message.id }));
      },
      close() {},
    };
    disconnect() {}
  }
  const before = Object.getOwnPropertyDescriptor(globalThis, 'AudioWorkletNode');
  Object.defineProperty(globalThis, 'AudioWorkletNode', { configurable: true, value: TestNode });
  t.after(() => before ? Object.defineProperty(globalThis, 'AudioWorkletNode', before) : Reflect.deleteProperty(globalThis, 'AudioWorkletNode'));
  const a = {} as AudioContext, b = {} as OfflineAudioContext;
  await Promise.all([prepareRecordedBank(a, id, bank), prepareRecordedBank(a, id, bank)]);
  await prepareRecordedBank(a, id, bank); await prepareRecordedBank(b, id, bank);
  assert.equal(registrations.length, 2);
  assert.ok(registrations.every(entry => entry.planes === 3 && entry.bytes === 4096 * 6 && entry.shared));
  assert.ok(recordedBankReady(a, id) && recordedBankReady(b, id));
  assert.deepEqual(original.pcm, reference); assert.deepEqual(original.right, rightReference);
  assert.equal((await loadRecordedBank(id, bank)).zones[0].takes[0], original);
  assert.throws(() => registerRecordedBank({ id: 'bad-stereo', zones: [{ takes: [{ rate: 24000, pcm: new Int16Array(4), right: new Int16Array(3) }] }] }), /matching/);
});

test('bundled mono WAV decoding still reproduces every native PCM16 code without adding stereo data', async () => {
  const definition = RECORDED_BANKS[0], file = definition.zones[0].files[0];
  const bytes = await readFile(new URL('../public/' + file, import.meta.url));
  const decoded = decodeRecordedPCM(bytes), data = bytes.indexOf(Buffer.from('data')) + 8;
  assert.equal(decoded.right, undefined);
  const exact = Buffer.alloc(decoded.pcm.byteLength);
  decoded.pcm.forEach((value, index) => exact.writeInt16LE(value, index * 2));
  assert.deepEqual(exact, bytes.subarray(data, data + exact.length));
});
