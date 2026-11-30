import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import 'fake-indexeddb/auto';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { makeProject, FACTORY_PRESETS } from '../src/model';
import { exportProjectPackage, importProjectPackage } from '../src/timeline/package';
import { encodeWav } from '../src/audio/wav';
import { readTimelineAudio } from '../src/timeline/assets';
import { emptyTimeline, newTimelineTrack } from '../src/timeline/model';
import { importAlignedStems } from '../src/timeline/stemImport';

function stem(name: string, level: number, rate = 44100, frames = 1009) {
  const samples = new Float32Array(frames * 2);
  samples[frames] = level;
  return new File([encodeWav([samples.buffer], rate, 'float32')], name, { type: 'audio/wav' });
}
const id = async (file: File) => createHash('sha256').update(new Uint8Array(await file.arrayBuffer())).digest('hex');
const signal = () => new AbortController().signal;
const ignore = () => {};

test('places stereo float stems on numerically ordered independent lanes at the same non-zero cursor and preserves original WAV bytes', async () => {
  const files = [stem('10 Vocals.wav', -1.35), stem('2 Bass.wav', 0.4), stem('1 Drums.wav', 0.7)];
  const base = { ...emptyTimeline(), tracks: [newTimelineTrack('Existing music')] };
  const progress: number[] = [];
  const next = await importAlignedStems(files, base, 7.75, signal(), (read, total) => progress.push(read / total));
  assert.deepEqual(next.tracks.map(track => track.name), ['Existing music', '1 Drums', '2 Bass', '10 Vocals']);
  assert.equal(base.tracks.length, 1);
  const layers = next.tracks.slice(1);
  for (const { takes, sections } of layers) {
    assert.equal(takes[0].startBeat, 7.75);
    assert.equal(sections[0].startBeat, 7.75);
    assert.equal(sections[0].endBeat, layers[0].sections[0].endBeat);
  }
  assert.deepEqual(next.assets.map(a => [a.sampleRate, a.frames]), Array(3).fill([44100, 1009]));
  for (const file of files) {
    const saved = await readTimelineAudio(await id(file));
    assert.deepEqual(await saved.arrayBuffer(), await file.arrayBuffer());
  }
  const project = makeProject('Aligned stems', FACTORY_PRESETS[0], emptyPhrase(), defaultMidiSettings(),
    undefined, undefined, undefined, next);
  const restored = await importProjectPackage(await exportProjectPackage(project));
  assert.deepEqual(restored.timeline, next);
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), 1);
  assert.deepEqual([...progress].sort((a,b) => a - b), progress);
});

test('rejects rate or frame mismatches and corrupted files before any originals are stored; allows corrected retry', async () => {
  const base = emptyTimeline(), good = stem('A.wav', -0.42);
  for (const bad of [stem('B.wav', -0.52, 48000), stem('C.wav', -0.53, 44100, 1010), new File(['invalid'], 'D.wav')]) {
    await assert.rejects(importAlignedStems([good, bad], base, 0, signal(), ignore), new RegExp(bad.name));
    await assert.rejects(readTimelineAudio(await id(good)));
  }
  assert.equal(base.assets.length, 0);
  const next = await importAlignedStems([good, stem('B.wav', -0.52)], base, 0, signal(), ignore);
  assert.equal(next.tracks.length, 2);
});

test('cancellation and group limits preserve existing session and require no partial audio', async () => {
  const base = emptyTimeline(), files = [stem('A.wav', 0.1234), stem('B.wav', 0.12345)];
  const stop = new AbortController();
  await assert.rejects(importAlignedStems(files, base, 2, stop.signal, (_read, _total, name) => {
    if (name === 'B.wav') stop.abort();
  }), { name: 'AbortError' });
  for (const file of files) await assert.rejects(readTimelineAudio(await id(file)));
  await assert.rejects(importAlignedStems([files[0]], base, 0, signal(), ignore), /2 and 8/);
  await assert.rejects(importAlignedStems(Array(9).fill(files[1]), base, 0, signal(), ignore), /2 and 8/);
  const full = { ...base, tracks: Array.from({length: 63}, () => newTimelineTrack('Existing')) };
  await assert.rejects(importAlignedStems(files, full, 0, signal(), ignore), /2 free/);
  assert.equal(full.tracks.length, 63);
});
