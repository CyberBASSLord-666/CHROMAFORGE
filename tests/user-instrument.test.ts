import assert from 'node:assert/strict';
import test from 'node:test';
import 'fake-indexeddb/auto';
import {
  encodeBank,
  hasLargeUserShelf,
  readBank,
  readUserShelf,
  writeUserShelf,
} from '../src/design/presetBank';
import {
  FACTORY_PRESETS,
  makeProject,
  parseProject,
  exportProject,
  parsePatch,
  PRESETS_KEY,
} from '../src/model';
import {
  applyUserInstrument,
  decodeUserSample,
  importUserSample,
  matchedUserZone,
  parseUserInstrument,
  userInstrumentId,
  type UserInstrument,
  type UserZone,
} from '../src/model/userInstrument';
import { changeInstrumentSource, recordedAudition } from '../src/model/recordedPatch';
import { loadRecordedBank } from '../src/audio/recorded';
import { InstrumentDSP, registerRecordedBank } from '../src/audio/instrument.js';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';

function wav(
  bits: number,
  format: number,
  channels: number,
  write: (v: DataView, p: number, i: number, c: number) => void,
  frames = 128,
) {
  const stride = channels * (bits / 8),
    size = frames * stride;
  const bytes = new ArrayBuffer(44 + size);
  const v = new DataView(bytes);
  v.setUint32(0, 0x52494646);
  v.setUint32(4, 36 + size, true);
  v.setUint32(8, 0x57415645);
  v.setUint32(12, 0x666d7420);
  v.setUint32(16, 16, true);
  v.setUint16(20, format, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, 48000, true);
  v.setUint32(28, 48000 * stride, true);
  v.setUint16(32, stride, true);
  v.setUint16(34, bits, true);
  v.setUint32(36, 0x64617461);
  v.setUint32(40, size, true);
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < channels; c++) write(v, 44 + i * stride + (c * bits) / 8, i, c);
  return new File([bytes], 'Mallet.wav', { type: 'audio/wav' });
}
const tone = (id: string, frames = 4000) => {
  const bytes = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++)
    bytes.writeInt16LE(Math.round(16000 * Math.sin((i * 2 * Math.PI * 250) / 48000)), i * 2);
  return { name: id, id, frames, rate: 48000, pcm: bytes.toString('base64') };
};
const zone = (root: number, id: string): UserZone => ({
  root,
  lowKey: 50,
  highKey: 76,
  lowVelocity: 1,
  highVelocity: 127,
  sampleIds: [id],
});
const make = (frames?: number): UserInstrument => ({
  name: 'Copper Mallets',
  samples: [tone('a', frames), tone('b', frames)],
  zones: [
    { ...zone(60, 'a'), highVelocity: 63 },
    { ...zone(60, 'b'), lowVelocity: 64, sampleIds: ['b', 'a'] },
    zone(64, 'b'),
  ],
});
const dry = FACTORY_PRESETS.find((p) => p.id === 'factory-recorded-steel-session')!;
const patch = applyUserInstrument({ ...dry, id: 'user-mallets', name: 'My mallets' }, make());

test('explicit mono WAV imports fold stereo and encode predictable PCM from 8/16/24/32-bit integer and float, rejecting invalid content', async () => {
  const expected = [
    [wav(8, 1, 1, (v, p) => v.setUint8(p, 192)), 16384],
    [wav(16, 1, 2, (v, p, _i, c) => v.setInt16(p, c ? 4096 : -8192, true)), -2048],
    [
      wav(24, 1, 1, (v, p) => {
        v.setUint16(p, 0, true);
        v.setInt8(p + 2, -64);
      }),
      -16384,
    ],
    [wav(32, 1, 1, (v, p) => v.setInt32(p, 1073741824, true)), 16384],
    [wav(32, 3, 2, (v, p, _i, c) => v.setFloat32(p, c ? 0.25 : 0.75, true)), 16384],
  ] as const;
  for (const [file, value] of expected) {
    const sample = await importUserSample(file, 'mono');
    assert.equal(sample.rate, 48000);
    assert.equal(sample.frames, 128);
    assert.ok(decodeUserSample(sample).pcm.every((n) => n === value));
  }
  await assert.rejects(
    importUserSample(wav(32, 3, 1, (v, p) => v.setFloat32(p, NaN, true))),
    /non-finite/,
  );
  await assert.rejects(importUserSample(wav(16, 1, 3, () => {})), /mono or stereo/);
  await assert.rejects(importUserSample(new File(['1234'], 'bad.wav')), /WAV/);
});

test('zone feedback matches real DSP at every key and velocity boundary; gaps stay silent, mono legato skips unmapped keys', async () => {
  const source = patch.userInstrument!;
  const data = await loadRecordedBank(patch.recordedBank!, source);
  assert.equal(data.zones[0].takes[0], data.zones[1].takes[1]);
  registerRecordedBank(data);
  const dsp = new InstrumentDSP(48000);
  dsp.apply({ type: 'patch', values: patch, instant: true });
  for (let key = 0; key < 128; key++)
    for (let vel = 1; vel <= 127; vel++) {
      const selection = matchedUserZone(source, key, vel);
      const actual = dsp.recordedZone(key, vel / 127);
      assert.equal(actual?.root, selection?.root);
      assert.equal(actual?.lowVelocity, selection?.lowVelocity);
    }
  const play = (id: string, note: number) =>
    dsp.apply({ type: 'noteOn', source: 'a', id, note, velocity: 1 });
  play('out', 49);
  assert.equal(dsp.keys.length, 0);
  play('in', 60);
  play('again', 60);
  assert.equal(dsp.voices[0].recording.take, data.zones[1].takes[0]);
  assert.equal(dsp.voices[1].recording.take, data.zones[1].takes[1]);
  const left = new Float32Array(1024);
  dsp.render(left, new Float32Array(1024), 0);
  assert.ok(left.some((n) => Math.abs(n) > 0.0001));
  dsp.apply({ type: 'patch', values: { mode: 'mono' } });
  play('gap', 90);
  assert.ok(dsp.voices.every((v: { note: number }) => v.note === 60));
  const keep = dsp.recordedZone(60, 1);
  for (let i = 0; i < 40; i++) registerRecordedBank({ id: 'user-sample-' + i, zones: [] });
  assert.equal(dsp.recordedZone(60, 1), keep);
  assert.equal(recordedAudition(patch)?.notes[0].note, 60);
  assert.equal(changeInstrumentSource(patch, 'steel-session').userInstrument, undefined);
});

test('self-contained JSON and preset bank restore exact audio, deduplicate shared track banks and reject altered IDs, broken references and over-budget data', async () => {
  const track = newTrack('synth', 'Mallets', patch),
    studio = { ...emptyStudio(), tracks: [track] };
  const p = makeProject('Song', patch, emptyPhrase(), defaultMidiSettings(), undefined, studio);
  const json = exportProject(p),
    disk = JSON.parse(json);
  assert.equal(disk.version, 11);
  assert.equal(disk.sampleInstruments.length, 1);
  assert.equal(disk.patch.userInstrument, undefined);
  assert.equal(disk.studio.tracks[0].patch.userInstrument, undefined);
  const loaded = parseProject(json);
  assert.deepEqual(loaded, p);
  assert.equal(loaded.patch.userInstrument, loaded.studio.tracks[0].patch.userInstrument);
  assert.deepEqual(await readBank(encodeBank([patch])), [patch]);
  const variant = { ...patch, id: 'user-other', name: 'Other', release: 1 };
  const savedBank = encodeBank([patch, variant]);
  assert.equal(JSON.parse(await savedBank.text()).sampleInstruments.length, 1);
  const copies = await readBank(savedBank);
  assert.equal(copies[0].userInstrument, copies[1].userInstrument);
  assert.throws(() => parseProject({ ...disk, sampleInstruments: [] }), /instrument pool/);
  assert.throws(
    () =>
      parseProject({
        ...disk,
        sampleInstruments: [...disk.sampleInstruments, ...disk.sampleInstruments],
      }),
    /Duplicate/,
  );
  assert.throws(
    () => parsePatch({ ...patch, recordedBank: 'user-sample-forged' }),
    /does not match/,
  );
  const raw = make();
  for (const bad of [
    { ...raw, samples: [{ ...raw.samples[0], pcm: '====' }] },
    { ...raw, zones: [{ ...raw.zones[0], sampleIds: ['absent'] }] },
    { ...raw, zones: [{ ...raw.zones[0], lowVelocity: 110, highVelocity: 4 }] },
    { ...raw, samples: [{ ...raw.samples[0], frames: 2 ** 22, pcm: 'AA==' }] },
  ])
    assert.throws(() => parseUserInstrument(bad));
  const next = { ...raw, zones: [{ ...raw.zones[0], lowKey: 30 }] };
  assert.notEqual(userInstrumentId(raw), userInstrumentId(next));
});

test('large portable presets round-trip through IndexedDB, recover after a failed local index switch and can be deleted', async () => {
  const disk = new Map<string, string>();
  let reject = false;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => disk.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (reject) throw Error('quota');
        disk.set(key, value);
      },
    },
  });
  const large = applyUserInstrument(patch, make(130000));
  await writeUserShelf(() => [large]);
  assert.ok(hasLargeUserShelf());
  assert.ok(disk.get(PRESETS_KEY)!.length < 150);
  assert.deepEqual(await readUserShelf(), [large]);
  reject = true;
  await assert.rejects(
    writeUserShelf(() => []),
    /quota/,
  );
  assert.deepEqual(await readUserShelf(), [large]);
  reject = false;
  await writeUserShelf(() => []);
  assert.equal(hasLargeUserShelf(), false);
  assert.deepEqual(await readUserShelf(), []);
});

test('a zone trims its source without overwriting the original, applies dB gain, loops across repeated wraps and releases to silence', async () => {
  const source = tone('recorded', 2048);
  const config = { ...zone(60, source.id), start: 0.25, end: 0.75, gainDb: -12, loop: true };
  const bank = parseUserInstrument({ name: 'Trimmed', samples: [source], zones: [config] });
  const edited = applyUserInstrument(dry, bank);
  assert.equal(edited.name, 'Trimmed');
  assert.equal(edited.id, edited.recordedBank);
  const decoded = await loadRecordedBank(edited.recordedBank!, bank);
  registerRecordedBank(decoded);
  assert.equal(decoded.zones[0].takes[0].pcm.length, 2048);
  const dsp = new InstrumentDSP(48000);
  dsp.apply({
    type: 'patch',
    instant: true,
    values: { ...edited, release: 0.005, delay: 0, reverb: 0, chorus: 0 },
  });
  dsp.apply({ type: 'noteOn', source: 'key', id: 'key', note: 60, velocity: 1 });
  const voice = dsp.voices[0];
  assert.equal(voice.recording.position, 512);
  assert.equal(voice.recording.end, 1535);
  const dryStart = decoded.zones[0].takes[0].pcm[512] / 32768;
  assert.ok(Math.abs(dsp.recordedSample(voice) - dryStart * 10 ** (-12 / 20)) < 1e-6);
  const l = new Float32Array(48000);
  dsp.render(l, new Float32Array(l.length), 0);
  assert.ok(l.subarray(-4000).some((v) => Math.abs(v) > 0.0001));
  assert.ok(voice.recording.position >= 512 && voice.recording.position <= 1536);
  dsp.apply({ type: 'sustain', source: 'key', value: 1 });
  dsp.apply({ type: 'noteOff', source: 'key', id: 'key', note: 60 });
  const pedal = new Float32Array(6000);
  dsp.render(pedal, new Float32Array(pedal.length), l.length);
  assert.ok(pedal.subarray(-1000).some((v) => Math.abs(v) > 0.0001));
  dsp.apply({ type: 'sustain', source: 'key', value: 0 });
  dsp.render(l, new Float32Array(l.length), l.length + pedal.length);
  assert.equal(dsp.voices.length, 0);
  assert.throws(
    () => parseUserInstrument({ ...bank, zones: [{ ...config, start: 0.9 }] }),
    /follow/,
  );
  assert.throws(() => parseUserInstrument({ ...bank, zones: [{ ...config, gainDb: 13 }] }), /gain/);
  assert.equal(parsePatch(edited).userInstrument?.zones[0].loop, true);
});

test('a standard Windows extensible PCM GUID is decoded and a foreign subtype is rejected', async () => {
  const simple = Buffer.from(
    await wav(16, 1, 1, (v, p) => v.setInt16(p, -7332, true)).arrayBuffer(),
  );
  const ext = Buffer.alloc(simple.length + 24);
  simple.copy(ext, 0, 0, 36);
  ext.writeUInt32LE(ext.length - 8, 4);
  ext.writeUInt32LE(40, 16);
  ext.writeUInt16LE(0xfffe, 20);
  ext.writeUInt16LE(22, 36);
  ext.writeUInt16LE(16, 38);
  ext.writeUInt32LE(4, 40);
  Buffer.from('0100000000001000800000aa00389b71', 'hex').copy(ext, 44);
  simple.copy(ext, 60, 36);
  const restored = await importUserSample(new File([ext], 'guitar.wav'));
  assert.ok(decodeUserSample(restored).pcm.every((x) => x === -7332));
  ext[59] ^= 1;
  await assert.rejects(importUserSample(new File([ext], 'foreign.wav')), /PCM WAV/);
});

test('large sessions with distinct banks restore through local revisions, recovery drafts, portable JSON and ZIP while ordinary metadata retains its 16 MiB cap', async () => {
  const { storeSessionAsync, readSessionAsync } = await import('../src/ui/Sessions');
  const { writeDraft, readDraft, draftEntry } = await import('../src/ui/draftStorage');
  const { projectJSONFile, readProjectJSON } = await import('../src/ui/projectTransfer');
  const { exportProjectPackage, importProjectPackage } = await import('../src/timeline/package');
  const studio = emptyStudio();
  const bytes = Buffer.alloc(2 * 1024 * 1024 - 18).toString('base64');
  const frames = (2 * 1024 * 1024 - 18) / 2;
  const sounds = Array.from({ length: 4 }, (_, n) =>
    applyUserInstrument(dry, {
      name: 'Long take ' + n,
      samples: ['a', 'b'].map((id) => ({ id, name: id, rate: 48000, frames, pcm: bytes })),
      zones: [{ ...zone(60 + n, 'a'), sampleIds: ['a', 'b'] }],
    }),
  );
  studio.tracks = sounds.map((sound) => newTrack('synth', sound.name, sound));
  const project = makeProject(
    'Long recordings',
    sounds[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
  const json = exportProject(project);
  assert.ok(json.length > 16 * 1024 * 1024);
  const index = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => index.get(k) ?? null,
      setItem: (k: string, v: string) => index.set(k, v),
      removeItem: (k: string) => index.delete(k),
    },
  });
  const check = (p: typeof project) => {
    assert.equal(p.patch.userInstrument, p.studio.tracks[0].patch.userInstrument);
    assert.deepEqual(
      p.studio.tracks.map((t) => t.patch.recordedBank),
      sounds.map((s) => s.recordedBank),
    );
  };
  await storeSessionAsync(project, 'full-samples');
  check(await readSessionAsync('full-samples'));
  const draft = await writeDraft(draftEntry('demo', 'w', project.name), json);
  check(await readDraft(draft));
  const file = new File([await projectJSONFile(project)], 'song.json');
  check(await readProjectJSON(file));
  check(await importProjectPackage(await exportProjectPackage(project)));
  const payload = JSON.parse(json);
  payload.padding = 'x'.repeat(16 * 1024 * 1024);
  assert.throws(() => parseProject(JSON.stringify(payload)), /16 MiB metadata/);
});

test('the downloadable Kiln Bells example opens through the instrument-file reader, covers both dynamics over four octaves and contains distinct pitched performances', async () => {
  const { readFile } = await import('node:fs/promises');
  const { readInstrumentFile } = await import('../src/design/instrumentFiles');
  const bytes = await readFile(
    new URL('../public/instruments/kiln-bells.chromainstrument.json', import.meta.url),
  );
  const bank = await readInstrumentFile(new File([bytes], 'kiln-bells.chromainstrument.json'));
  assert.equal(bank.name, 'Kiln Bells');
  assert.equal(bank.samples.length, 16);
  assert.equal(bank.zones.length, 8);
  assert.equal(new Set(bank.samples.map((s) => s.pcm)).size, 16);
  for (let key = 36; key <= 84; key++)
    for (const velocity of [1, 74, 75, 127]) {
      const zone = matchedUserZone(bank, key, velocity)!;
      assert.equal(zone.sampleIds.length, 2);
      assert.ok(velocity >= zone.lowVelocity && velocity <= zone.highVelocity);
    }
  for (const zone of bank.zones) {
    const take = decodeUserSample(bank.samples.find((s) => s.id === zone.sampleIds[0])!);
    const expected = 440 * 2 ** ((zone.root - 69) / 12);
    const power = (hz: number) => {
      let a = 0,
        b = 0;
      for (let i = 1200; i < 6000; i++) {
        const phase = (2 * Math.PI * hz * i) / take.rate;
        a += take.pcm[i] * Math.cos(phase);
        b += take.pcm[i] * Math.sin(phase);
      }
      return a * a + b * b;
    };
    assert.ok(power(expected) > power(expected * 2 ** (1 / 12)) * 10);
    assert.ok(take.pcm.every((n) => Math.abs(n) < 28000));
    assert.equal(take.pcm[0], 0);
    assert.equal(take.pcm.at(-1), 0);
  }
});

test('custom preset audition finds actually playable layers, bypasses completely hidden zones and fits the two-bar preview', () => {
  const source = make();
  const partial = { ...zone(97, 'a'), lowKey: 40, highKey: 70 };
  const near = { ...zone(53, 'b'), lowKey: 40, highKey: 68 };
  const bank = { ...source, zones: [near, partial, { ...partial, sampleIds: ['b'] }] };
  const preview = recordedAudition(applyUserInstrument(dry, bank))!.notes;
  assert.equal(preview.length, 2);
  const zones = new Set(
    preview.map((p) => matchedUserZone(bank, p.note, Math.round(p.velocity * 127))),
  );
  assert.deepEqual(zones, new Set([near, partial]));
  const many = {
    ...source,
    zones: Array.from({ length: 20 }, (_, i) => ({
      ...zone(36 + i, 'a'),
      lowKey: 36 + i,
      highKey: 36 + i,
    })),
  };
  const sequence = recordedAudition(applyUserInstrument(dry, many))!.notes;
  assert.equal(sequence.length, 6);
  assert.equal(sequence[0].note, 36);
  assert.equal(sequence.at(-1)?.note, 55);
});

test('a full Studio restores 33 independently named sample instruments from pooled PCM', () => {
  const instrument = (i: number) => applyUserInstrument(patch, { ...make(), name: 'Prepared keys ' + i });
  const studio = emptyStudio();
  studio.tracks = Array.from({ length: 32 }, (_, i) => newTrack('synth', 'Take ' + (i+1), instrument(i)));
  const project = makeProject('Prepared orchestra', instrument(32), emptyPhrase(), defaultMidiSettings(), undefined, studio);
  const text = exportProject(project);
  assert.equal(JSON.parse(text).sampleInstruments.length, 33);
  const restored = parseProject(text);
  assert.equal(restored.version, 12);
  assert.deepEqual(restored, project);
});

test('preparing a 32-bank song keeps every upcoming first note available while stale banks are evicted', async () => {
  const bank = await loadRecordedBank(patch.recordedBank!, patch.userInstrument);
  const ids = Array.from({length:32}, (_,i) => 'user-sample-capacity-' + i);
  for (let i = 0; i < 40; i++)
    registerRecordedBank({ id: 'user-sample-previous-' + i, zones: bank.zones });
  for (const id of ids) registerRecordedBank({ id, zones: bank.zones, keep: ids });
  for (const id of ids) {
    const voice = new InstrumentDSP(48000, 8);
    voice.apply({type: 'patch', values:{recordedBank:id}});
    assert.ok(voice.recordedZone(60,.7));
  }
  const evicted = registerRecordedBank({id:'user-sample-next',zones:bank.zones});
  assert.ok(evicted.length >= 16);
});
