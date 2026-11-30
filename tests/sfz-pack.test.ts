import test from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { readSfzPack } from '../src/design/sfzPack';
import { exportSfz } from '../src/design/sfz';

const sfz = strToU8('<region> key=48 sample=media/Bass C3.wav');
const take = Buffer.alloc(44 + 128);
take.write('RIFF');
take.writeUInt32LE(take.length - 8, 4);
take.write('WAVEfmt ', 8);
take.writeUInt32LE(16, 16);
take.writeUInt16LE(1, 20);
take.writeUInt16LE(1, 22);
take.writeUInt32LE(22050, 24);
take.writeUInt32LE(44100, 28);
take.writeUInt16LE(2, 32);
take.writeUInt16LE(16, 34);
take.write('data', 36);
take.writeUInt32LE(128, 40);
for (let i = 0; i < 64; i++) take.writeInt16LE(i * 110 - 3200, 44 + i * 2);
const zip = (entries: Record<string, Uint8Array>) => new Blob([zipSync(entries)]);

test('opens a nested compressed SFZ pack and the sampler’s own stored ZIP without changing the audio', async () => {
  const bank = await readSfzPack(zip({
    'My pack/Bass.sfz': sfz, 'My pack/media/Bass C3.wav': take, 'My pack/README.txt': strToU8('Credits'),
    '__MACOSX/My pack/._Bass.sfz': new Uint8Array(),
    'My pack/backup/media/Bass C3.wav': take,
  }));
  assert.equal(bank.name, 'Bass');
  assert.equal(bank.zones[0].root, 48);
  assert.equal(bank.samples[0].name, 'Bass C3.wav');
  assert.equal(bank.samples[0].rate, 22050);
  assert.equal(bank.samples[0].pcm, take.subarray(44).toString('base64'));
  const round = await readSfzPack(exportSfz(bank));
  assert.equal(round.samples[0].pcm, bank.samples[0].pcm);
  assert.equal(round.zones[0].root, 48);
});

test('rejects empty, incomplete, out-of-folder, oversized or ambiguous packages', async () => {
  await assert.rejects(readSfzPack(new Blob()), /ZIP/);
  await assert.rejects(readSfzPack(zip({ 'One.sfz': sfz, 'two.sfz': sfz })), /one SFZ map/);
  await assert.rejects(readSfzPack(zip({ 'One.sfz': sfz, 'ONE.SFZ': sfz })), /duplicate paths/);
  await assert.rejects(readSfzPack(zip({ 'One.sfz': sfz, '../media/Bass C3.wav': take })), /relative paths/);
  await assert.rejects(readSfzPack(zip({ 'Folder/One.sfz': sfz, 'elsewhere/media/Bass C3.wav': take })), /beside it/);
  await assert.rejects(readSfzPack(zip({ 'One.sfz': sfz, 'backup/media/Bass C3.wav': take })), /Missing SFZ recording/);
  await assert.rejects(readSfzPack(zip({ 'One.sfz': new Uint8Array(512 * 1024 + 1) })), /size limits/);
  await assert.rejects(readSfzPack(zip(Object.fromEntries(Array.from({ length: 257 }, (_, i) => [i + '.txt', new Uint8Array()])))), /256 archive entries/);
});
