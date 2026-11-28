import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sampleCollection,
  searchSamples,
  replaceMappedSample,
} from '../src/design/sampleCollection';
import { type UserInstrument, type UserSample } from '../src/model/userInstrument';

function sampleFile(path: string) {
  const file = new File(['test'], path.split('/').at(-1)!);
  Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
}
const take = (id: string, frames: number): UserSample => ({
  id,
  frames,
  name: id,
  rate: 8000,
  pcm: '',
});
const zone = {
  root: 60,
  lowKey: 0,
  highKey: 127,
  lowVelocity: 1,
  highVelocity: 127,
  start: 0.2,
  end: 0.3,
  loop: true,
  gainDb: -6,
  sampleIds: ['a'],
};
test('a selected directory searches names and path words without decoding data and preserves duplicate basenames', () => {
  const items = sampleCollection([
    sampleFile('Lamps/Quiet/Béll.wav'),
    sampleFile('Lamps/Bright/bell.wav'),
    sampleFile('Lamps/Notes.txt'),
  ]);
  assert.deepEqual(
    searchSamples(items, 'bell').map((i) => i.path),
    ['Lamps/Bright/bell.wav', 'Lamps/Quiet/Béll.wav'],
  );
  assert.deepEqual(
    searchSamples(items, 'bell quiet').map((i) => i.path),
    ['Lamps/Quiet/Béll.wav'],
  );
  assert.throws(() => sampleCollection([sampleFile('Notes.txt')]), /No WAVs/);
  assert.throws(() => sampleCollection({ length: 4097 }), /4,096/);
});
test('a mapped replacement preserves identity, every shared mapping and undo source, and rejects oversized or unplayable trims', () => {
  const bank: UserInstrument = {
    name: 'Glass',
    samples: [take('a', 1000), take('b', 800)],
    zones: [zone, { ...zone, lowKey: 32, highKey: 65 }],
  };
  const next = replaceMappedSample(bank, 'a', take('new', 500));
  assert.equal(next.zones, bank.zones);
  assert.equal(next.samples[0].id, 'a');
  assert.equal(next.samples[0].name, 'new');
  assert.equal(next.samples[1], bank.samples[1]);
  assert.equal(bank.samples[0].frames, 1000);
  assert.throws(() => replaceMappedSample(bank, 'a', take('short', 3)), /too short.*zone 1/);
  assert.throws(() => replaceMappedSample(bank, 'a', take('large', 2097152)), /budget/);
  assert.throws(() => replaceMappedSample(bank, 'gone', take('new', 500)), /no longer mapped/);
});
