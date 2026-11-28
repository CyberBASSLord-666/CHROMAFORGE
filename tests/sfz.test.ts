import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import { exportSfz, importSfz, parseSfzMap } from '../src/design/sfz';
import { matchedUserZone } from '../src/model/userInstrument';

const map = (source: string) => new File([source], 'Felt keys.sfz');
function file(name: string, code = 12345) {
  const b = Buffer.alloc(44 + 128);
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
  b.writeUInt32LE(128, 40);
  for (let i = 0; i < 64; i++) b.writeInt16LE(code, 44 + i * 2);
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
test('SFZ import reports unsupported opcodes, directives, layering, missing or ambiguous files, and incomplete alternates', async () => {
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
    importSfz(map('<region> sample=x.wav\n<region> sample=y.wav'), [file('x.wav'), file('y.wav')]),
    /simultaneous/,
  );
  await assert.rejects(
    importSfz(map('<region> seq_length=2 sample=x.wav'), [file('x.wav')]),
    /missing a position/,
  );
  await assert.rejects(
    importSfz(map('<region> loop_mode=loop_continuous sample=x.wav'), [file('x.wav')]),
    /loop_continuous/,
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
