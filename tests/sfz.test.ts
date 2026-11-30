import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { exportSfz, importSfz, parseSfzMap } from '../src/design/sfz';
import {
  matchedUserZone, matchedUserZones, parseUserInstrument, samplePlaybackFrames, userInstrumentId,
} from '../src/model/userInstrument';

const map = (source: string) => new File([source], 'Felt keys.sfz');
function file(name: string, code = 12345, frames = 64) {
  const b = Buffer.alloc(44 + frames * 2);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(22050, 24);
  b.writeUInt32LE(44100, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) b.writeInt16LE(code, 44 + i * 2);
  return new File([b], name);
}
test('SFZ group inheritance, pitch names, key overrides, default path, ordered round robins and trim import together', async () => {
  const f1 = file('C 1.wav'),
    f2 = file('C 2.wav', -1000);
  const bank = await importSfz(
    map(
      [
        '<control> default_path=samples/',
        '<global> key=C4 lovel=0 hivel=63 volume=-3.5',
        '<group> lokey=45 hikey=50 seq_length=2 offset=8 end=47 loop_mode=loop_sustain loop_start=8 loop_end=47',
        '<region> seq_position=2 sample=C 2.wav // firm',
        '<region>seq_position=1 sample=C 1.wav',
        '<group> key=Db4 lovel=64 hivel=127',
        '<region> sample=C 1.wav',
      ].join('\n'),
    ),
    [f1, f2],
  );
  assert.equal(bank.samples.length, 2);
  assert.equal(bank.zones.length, 2);
  assert.deepEqual(bank.zones[0], {
    root: 60,
    lowKey: 45,
    highKey: 50,
    lowVelocity: 1,
    highVelocity: 63,
    start: 0.125,
    end: 0.75,
    gainDb: -3.5,
    loop: true,
    sampleIds: [bank.samples[1].id, bank.samples[0].id],
  });
  assert.equal(bank.zones[1].root, 61);
  assert.equal(matchedUserZone(bank, 45, 63), bank.zones[0]);
  assert.equal(matchedUserZone(bank, 45, 64), undefined);
});
test('SFZ import reports unsupported opcodes, directives, layer limits, missing or ambiguous files, and incomplete alternates', async () => {
  assert.throws(() => parseSfzMap('<region> sample=take.wav pan=-50'), /pan.*line 1/);
  assert.throws(() => parseSfzMap('#include "outside.sfz"'), /directive/);
  assert.throws(() => parseSfzMap('<region> sample=../outside.wav'), /relative/);
  assert.throws(() => parseSfzMap('<region> sample=https://example.org/s.wav'), /relative/);
  await assert.rejects(importSfz(map('<region> sample=missing.wav'), []), /Missing/);
  await assert.rejects(
    importSfz(map('<region> sample=sample.wav'), [file('sample.wav'), file('sample.wav')]),
    /Ambiguous/,
  );
  await assert.rejects(
    importSfz(map(Array(9).fill('<region> sample=x.wav').join('\n')), [file('x.wav')]),
    /simultaneous/,
  );
  await assert.rejects(
    importSfz(map('<region> seq_length=2 sample=x.wav'), [file('x.wav')]),
    /missing a position/,
  );
  await assert.rejects(
    importSfz(map('<region> loop_mode=unrecognized sample=x.wav'), [file('x.wav')]),
    /unrecognized/,
  );
});
test('SFZ export writes a readable stored ZIP with original PCM, resolves nearest-root overlaps and imports back with equivalent key/velocity routing', async () => {
  const initial = await importSfz(
    map('<region> key=48 sample=low.wav\n<region> key=72 sample=high.wav'),
    [file('low.wav'), file('high.wav', -8000)],
  );
  const bank = {
    ...initial,
    zones: initial.zones.map((z, i) => ({
      ...z,
      lowKey: 0,
      highKey: 127,
      lowVelocity: i ? 64 : 1,
      highVelocity: 127,
    })),
  };
  const zip = unzipSync(new Uint8Array(await exportSfz(bank).arrayBuffer()));
  const files = Object.entries(zip).map(([path, bytes]) => {
    const f = new File([Uint8Array.from(bytes)], path.split('/').at(-1)!);
    Object.defineProperty(f, 'webkitRelativePath', { value: 'extract/' + path });
    return f;
  });
  const round = await importSfz(
    files.find((f) => f.name.endsWith('.sfz'))!,
    files.filter((f) => f.name.endsWith('.wav')),
  );
  assert.equal(round.samples.length, 2);
  assert.deepEqual(round.samples.map((s) => s.pcm).sort(), bank.samples.map((s) => s.pcm).sort());
  for (let key = 0; key < 128; key++)
    for (const vel of [1, 63, 64, 127])
      assert.equal(matchedUserZone(round, key, vel)?.root, matchedUserZone(bank, key, vel)?.root);
});

test('overlapping SFZ regions sound together, with independent round robins and interior loop points', async () => {
  const bank = await importSfz(map([
    '<global> lokey=40 hikey=76 pitch_keycenter=60 seq_length=2',
    '<group> volume=-4 loop_mode=loop_sustain',
    '<region> seq_position=2 offset=4 end=62 loop_start=12 loop_end=44 sample=p2.wav',
    '<region> seq_position=1 offset=4 end=62 loop_start=12 loop_end=44 sample=p1.wav',
    '<group> volume=-9 loop_mode=loop_continuous',
    '<region> seq_position=1 offset=4 end=62 loop_start=12 loop_end=44 sample=s1.wav',
    '<region> seq_position=2 offset=4 end=62 loop_start=12 loop_end=44 sample=s2.wav',
  ].join('\n')), ['p1', 'p2', 's1', 's2'].map((n, i) => file(n + '.wav', i * 300 + 5)));
  const byId = new Map(bank.samples.map((s) => [s.id, s.name]));
  const firing = matchedUserZones(bank, 60, 88);
  assert.deepEqual(firing.map((z) => z.sampleIds.map((id) => byId.get(id))),
    [['p1.wav', 'p2.wav'], ['s1.wav', 's2.wav']]);
  assert.deepEqual(firing.map((z) => [z.layer ?? 1, z.gainDb, z.loopMode]),
    [[1, -4, undefined], [2, -9, 'continuous']]);
  for (const z of firing)
    assert.deepEqual(samplePlaybackFrames(z, 64), {start:4,end:62,loopStart:12,loopEnd:44});
  assert.deepEqual(matchedUserZones(bank, 39, 88), []);
});

test('SFZ stacked layers preserve sparse native layer numbers, key precedence, gains and loop bounds through export', async () => {
  const samples = ['a','b','c'].map((n, i) => file(n+'.wav', 500+i));
  const initial = await importSfz(map(['a','b','c'].map((n, i) =>
    '<region> key=' + (48 + 12*i) + ' sample=' + n + '.wav').join('\n')), samples);
  const [a,b,c] = initial.zones;
  const bank = parseUserInstrument({ ...initial, zones: [
    { ...a, layer: 3, lowKey: 0, highKey: 127, highVelocity: 100, gainDb: -8 },
    { ...b, layer: 3, lowKey: 30, highKey: 99, lowVelocity: 45, gainDb: -12 },
    { ...c, layer: 7, lowKey: 35, highKey: 79, start:.125, end:.95,
      loop:true,loopStart:.25,loopEnd:.7, loopMode:'continuous',gainDb:-4 },
  ] });
  const archive = unzipSync(new Uint8Array(await exportSfz(bank).arrayBuffer()));
  const files = Object.entries(archive).map(([path, bytes]) => new File([Uint8Array.from(bytes)],path));
  const sfz = files.find((f) => f.name.endsWith('.sfz'))!;
  const round = await importSfz(sfz, files.filter((f) => f.name.endsWith('.wav')));
  const signature = (z: typeof a) => [z.layer, z.root, z.gainDb, z.loopMode, samplePlaybackFrames(z,64)];
  for (let key=0;key<128;key++) for (const vel of [1,44,45,100,101,127])
    assert.deepEqual(matchedUserZones(round,key,vel).map(signature),matchedUserZones(bank,key,vel).map(signature));
});

test('legacy zone identity survives canonical defaults and independent bounds validate every alternate', async () => {
  const kiln = JSON.parse(await readFile(new URL('../public/instruments/kiln-bells.chromainstrument.json', import.meta.url), 'utf8'));
  assert.equal(userInstrumentId(kiln.instrument),
    'user-sample-d1b8d798c6a0eb0c55bc03a6076ad54f42036a7fbec4e7e6f62b3302a9b1c5cd');
  const f1=file('x.wav'),f2=file('y.wav',-34,4);
  const original = await importSfz(map('<region> key=60 sample=x.wav\n<region> key=61 sample=y.wav'), [f1,f2]);
  const [z] = original.zones;
  const withZone = (edits: object) => ({...original,zones:[{...z,...edits}]});
  const both = original.samples.map((s)=>s.id);
  const legacy = withZone({loop:true});
  assert.equal(userInstrumentId(legacy), userInstrumentId(withZone({loop:true,layer:1,loopStart:0,loopEnd:1})));
  assert.notEqual(userInstrumentId(legacy), userInstrumentId(withZone({loop:true,layer:2})));
  assert.notEqual(userInstrumentId(legacy), userInstrumentId(withZone({loop:true,loopMode:'continuous'})));
  assert.throws(() => parseUserInstrument(withZone({layer:9})), /layer/);
  assert.throws(() => parseUserInstrument(withZone({loopStart:.2,loopEnd:.8})), /Enable/);
  assert.throws(() => parseUserInstrument(withZone({loop:true, start:.3, loopStart:.2})), /loop start/);
  assert.throws(() => parseUserInstrument(withZone({loop:true,loopStart:.01,loopEnd:.03,sampleIds:both})), /two frames/);
});

test('parallel SFZ round robins with identical geometry and gain retain each take, including wraparound partners', async () => {
  const takes = ['close-a', 'close-b', 'room-a', 'room-b'];
  const bank = await importSfz(map([
    '<global> key=60 seq_length=2',
    '<group>',
    '<region> seq_position=1 sample=close-a.wav',
    '<region> seq_position=2 sample=close-b.wav',
    '<group>',
    '<region> seq_position=1 sample=room-a.wav',
    '<region> seq_position=2 sample=room-b.wav',
  ].join('\n')), takes.map((n, i) => file(n + '.wav', i + 50)));
  const sourceById = new Map(bank.samples.map((sample) => [sample.id, sample.name]));
  assert.deepEqual(matchedUserZones(bank, 60, 80).map((zone) =>
    zone.sampleIds.map((id) => sourceById.get(id))),
  [['close-a.wav', 'close-b.wav'], ['room-a.wav', 'room-b.wav']]);
});

test('unequal round robin source lengths retain each inclusive SFZ trim and interior loop frame', async () => {
  const source = [
    '<global> key=60 seq_length=2 loop_mode=loop_sustain',
    '<region> seq_position=1 offset=1 end=6 loop_start=2 loop_end=5 sample=short.wav',
    '<region> seq_position=2 offset=20 end=87 loop_start=31 loop_end=74 sample=long.wav',
  ].join('\n');
  const bank = await importSfz(map(source), [file('short.wav', 42, 8), file('long.wav', 48, 100)]);
  const archive = unzipSync(new Uint8Array(await exportSfz(bank).arrayBuffer()));
  const regions = parseSfzMap(new TextDecoder().decode(archive[Object.keys(archive).find((path) => path.endsWith('.sfz'))!]));
  assert.deepEqual(regions.map(({ offset, end, loop_start, loop_end }) =>
    [offset, end, loop_start, loop_end]), [['1','6','2','5'], ['20','87','31','74']]);
});

test('a valid eight-layer third-party map imports even when greedy file order would need a ninth layer', async () => {
  const common = Array(6).fill('<region> sample=source.wav');
  const rest = [[29,41],[59,71],[39,51],[49,61]].map(([low, high]) =>
    '<region> lokey=' + low + ' hikey=' + high + ' sample=source.wav');
  const bank = await importSfz(map([...common, ...rest].join('\n')), [file('source.wav')]);
  const counts = [25,30,40,45,50,55,60,65,72].map((key) => matchedUserZones(bank,key,67).length);
  assert.deepEqual(counts, [6,7,8,7,8,7,8,7,6]);
});
