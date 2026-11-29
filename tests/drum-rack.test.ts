import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FACTORY_PRESETS } from '../src/model';
import { emptyStudio, newTrack, parseStudio, removeScene, removeUnusedAssets } from '../src/studio/model';
import { parseDrumRack, setDrumPad } from '../src/studio/drumRack';
import { freezeSourceKey } from '../src/studio/freeze';

const a = { id: 'wood', name: 'Wood.wav', mime: 'audio/wav', data: 'YWJj' };
const b = { id: 'metal', name: 'Metal.wav', mime: 'audio/wav', data: 'YWRk' };
function studio() {
  const s = emptyStudio(), t = newTrack('drums', 'Kitchen', FACTORY_PRESETS[0]);
  s.tracks = [t];
  s.scenes.push({ id: 'scene2', bars: 1, name: 'B' });
  return { s, id: t.id };
}
test('independent pads share portable sources and clearing the final reference reclaims exactly that sound', () => {
  const { s, id } = studio();
  let next = setDrumPad(s, id, 36, { note: 36, assetId: a.id, gain: 0.7 }, a);
  next = setDrumPad(next, id, 38, { note: 38, assetId: a.id, gain: 1.1 }, a);
  assert.deepEqual(next.assets, [a]);
  next = setDrumPad(next, id, 36, { note: 36, assetId: b.id, gain: 0.8 }, b);
  assert.deepEqual(removeUnusedAssets(next).assets, [a, b]);
  assert.deepEqual(parseStudio(removeScene(next, 'scene2')).tracks[0].drumRack, next.tracks[0].drumRack);
  next = setDrumPad(next, id, 38);
  assert.deepEqual(next.assets, [b]);
  assert.equal(next.tracks[0].drumRack?.length, 1);
  const sample = newTrack('sample', 'Shared', FACTORY_PRESETS[0]);
  sample.clips[next.scenes[0].id] = { kind: 'sample', assetId: b.id };
  next.tracks.push(sample);
  assert.deepEqual(setDrumPad(next, id, 36).assets, [b], 'sample clip still references last pad sound');
  assert.deepEqual(s.tracks[0].drumRack, undefined);
});
test('project validation rejects conflicting pads, orphan references, invalid gains and incompatible tracks', () => {
  const { s, id } = studio(), valid = { note: 36, assetId: a.id, gain: 1 };
  const checked = (pads: unknown[]) => parseDrumRack(pads, new Set([a.id]));
  assert.throws(() => checked([valid, valid]), /distinct/);
  assert.throws(() => checked([{ ...valid, gain: NaN }]), /level/);
  assert.throws(() => checked([{ ...valid, transpose: 24.5 }]), /tuning/);
  assert.throws(() => checked([{ ...valid, choke: 9 }]), /choke/);
  assert.throws(() => checked([{ ...valid, assetId: 'absent' }]), /missing/);
  assert.throws(() => checked([{ ...valid, note: 128 }]), /key/);
  assert.throws(() => checked(Array.from({ length: 17 }, (_, note) => ({ ...valid, note }))), /16/);
  const next = setDrumPad(s, id, 36, valid, a);
  assert.throws(() => parseStudio({ ...next, tracks: [{ ...next.tracks[0], kind:'synth' }] }), /drum track/);
});
test('freezing a drum rack keys the custom samples, pad levels, identity and MIDI key', () => {
  const { s, id } = studio(), pad = { note: 36, assetId: a.id, gain: 1 };
  const sound = setDrumPad(s, id, 36, pad, a);
  const key = freezeSourceKey(sound, sound.tracks[0], 120);
  const quiet = setDrumPad(sound, id, 36, { ...pad, gain: 0.5 });
  assert.notEqual(key, freezeSourceKey(quiet, quiet.tracks[0], 120));
  const changed = { ...sound, assets: [{ ...a, data: b.data }] };
  assert.notEqual(key, freezeSourceKey(changed, changed.tracks[0], 120));
  const restored = parseStudio(JSON.parse(JSON.stringify(sound)));
  assert.equal(key, freezeSourceKey(restored, restored.tracks[0], 120));
});

test('reimporting identical file contents at the project source-count limit returns the same embedded asset', async () => {
  const { StudioPlayback } = await import('../src/studio/playback');
  const { ASSET_LIMIT } = await import('../src/studio/model');
  const assets = Array.from({ length: ASSET_LIMIT }, (_, i) => ({
    ...a, id: 'sound-' + i, data: Buffer.from('wave-' + i).toString('base64'),
  }));
  const target = assets.at(-1)!;
  const port = { session: { assets }, getAsset: async () => ({}) };
  const load = (file: File, kept = assets) => Reflect.apply(StudioPlayback.prototype.importSample, port, [file, kept]);
  const file = new File([Buffer.from(target.data, 'base64')], 'Identical renamed.wav', { type: 'audio/wav' });
  assert.equal(await load(file), target);
  const unique = new File([new Uint8Array([1,2,3])], 'Another.wav', { type: 'audio/wav' });
  await assert.rejects(load(unique), /pool is full/);
  assert.ok((await load(unique, assets.slice(0, -1))).id);
});
