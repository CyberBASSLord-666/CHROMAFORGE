import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import 'fake-indexeddb/auto';
import { zipSync, unzipSync } from 'fflate';
import {
  beginAudioAsset,
  recoverAudioDrafts,
  finishAudioDraft,
  discardAudioDraft,
  inspectTimelineAudio,
  openTimelineAudio,
  checkProjectAssets,
  storedAudio,
  storeTimelineAudio,
  readTimelineAudio,
  getAssetPeaks,
} from '../src/timeline/assets';
import { Sha256, crc32 } from '../src/timeline/digest';
import {
  importProjectPackage,
  exportProjectPackage,
} from '../src/timeline/package';
import { emptyTimeline } from '../src/timeline/model';
import { emptyPhrase } from '../src/loop/phrase';
import { makeProject, exportProject, FACTORY_PRESETS } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';

const digest = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');
function wave(
  frames: number,
  code = 42,
  ch: 1 | 2 = 1,
  bits = 16,
  floating = false,
) {
  const unit = bits / 8,
    length = frames * unit * ch,
    bytes = new Uint8Array(56 + length + (length % 2));
  const v = new DataView(bytes.buffer);
  v.setUint32(0, 0x52494646);
  v.setUint32(4, bytes.length - 8, true);
  v.setUint32(8, 0x57415645);
  v.setUint32(12, 0x4a554e4b);
  v.setUint32(16, 3, true);
  bytes.set([1, 2, 3], 20);
  v.setUint32(24, 0x666d7420);
  v.setUint32(28, 16, true);
  v.setUint16(32, floating ? 3 : 1, true);
  v.setUint16(34, ch, true);
  v.setUint32(36, 8000, true);
  v.setUint32(40, 8000 * ch * unit, true);
  v.setUint16(44, ch * unit, true);
  v.setUint16(46, bits, true);
  v.setUint32(48, 0x64617461);
  v.setUint32(52, length, true);
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < ch; c++) {
      const p = 56 + (i * ch + c) * unit,
        f = Math.sin((i + code) * 0.08) * (c ? -0.75 : 0.5);
      if (floating) v.setFloat32(p, f, true);
      else if (bits === 16) v.setInt16(p, f * 32768, true);
      else if (bits === 24) {
        const n = (f * 8388608) | 0;
        v.setUint16(p, n & 65535, true);
        v.setInt8(p + 2, n >> 16);
      } else v.setInt32(p, f * 2147483648, true);
    }
  return bytes;
}
test('incremental SHA-256 and ZIP CRC match independent implementations at boundary lengths', () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 127, 128, 129, 65536]) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => i % 253),
      hash = new Sha256();
    for (let i = 0; i < n; i += 13) hash.update(bytes.subarray(i, i + 13));
    assert.equal(hash.finish(), digest(bytes));
  }
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});
test('two-minute 24-bit stereo WAV preserves container metadata, digest, waveform and exact source samples in bounded reads', async () => {
  const bytes = wave(125 * 8000, 22, 2, 24),
    blob = new Blob([bytes]);
  const a = await storeTimelineAudio(blob, 'Room'),
    reader = await openTimelineAudio(a);
  assert.equal(a.id, digest(bytes));
  assert.equal(a.duration, 125);
  assert.equal(a.channels, 2);
  assert.equal((await getAssetPeaks(a.id))!.length, 512);
  assert.ok((await getAssetPeaks(a.id))![5] > 0.7);
  for (const pos of [0, 52429, 166609, 999999]) {
    const [l, r] = await reader.readFrames(pos, 3);
    assert.equal(l.length, Math.min(3, a.frames - pos));
    assert.ok(Math.abs(l[0] - Math.sin((pos + 22) * 0.08) * 0.5) < 0.000001);
    assert.ok(Math.abs(r[0] - Math.sin((pos + 22) * 0.08) * -0.75) < 0.000001);
  }
  assert.equal((await reader.readFrames(a.frames + 3, 4))[0].length, 0);
  await assert.rejects(reader.readFrames(-1, 3));
  await assert.rejects(reader.readFrames(0, 1048577));
  const bad = bytes.slice(0, 300);
  await assert.rejects(
    inspectTimelineAudio(new Blob([bad]), 'Bad'),
    /Incomplete/,
  );
  for (const [bits, floating] of [
    [32, false],
    [32, true],
  ] as const) {
    const a = await storeTimelineAudio(
      new Blob([wave(100, 21, 1, bits, floating)]),
      'Format',
    );
    assert.ok(
      Math.abs(
        (await (await openTimelineAudio(a)).readFrames(0, 1))[0][0] -
          Math.sin(21 * 0.08) * 0.5,
      ) < 0.000001,
    );
  }
});
test('append and finalization quota failures can be retried and abandoned takes recover through immutable drafts', async () => {
  const w = await beginAudioAsset({
      name: 'Recovered',
      sampleRate: 48000,
      channels: 1,
    }),
    part = [new Float32Array(128).fill(0.5)];
  await w.append(part);
  const original = IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add = function (v, k) {
    const r = original.call(this, v, k);
    if (this.name === 'parts') this.transaction.abort();
    return r;
  };
  try {
    await assert.rejects(w.append(part));
  } finally {
    IDBObjectStore.prototype.add = original;
  }
  await w.append(part);
  assert.ok(!(await recoverAudioDrafts()).some((d) => d.id === w.id));
  await w.preserve();
  const draft = (await recoverAudioDrafts()).find((d) => d.id === w.id);
  assert.equal(draft?.frames, 256);
  const a = await finishAudioDraft(w.id);
  assert.equal(a.frames, 256);
  assert.equal(a.bytes, 556);
  assert.equal(
    (await (await openTimelineAudio(a)).readFrames(0, 1))[0][0],
    0.5,
  );
  const second = await beginAudioAsset({
    name: 'Retry',
    sampleRate: 8000,
    channels: 1,
  });
  await second.append(part);
  const originalPut = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (v, k) {
    const r = originalPut.call(this, v, k);
    if (this.name === 'audio') this.transaction.abort();
    return r;
  };
  try {
    await assert.rejects(second.finalize());
  } finally {
    IDBObjectStore.prototype.put = originalPut;
  }
  assert.equal((await second.finalize()).frames, 128);
  const empty = await beginAudioAsset({
    name: 'Empty',
    sampleRate: 8000,
    channels: 1,
  });
  await empty.preserve();
  await discardAudioDraft(empty.id);
  assert.ok(!(await recoverAudioDrafts()).some((d) => d.id === empty.id));
});
test('portable archive round-trips and bad audio or a conflicting ID aborts every file in the package', async () => {
  const t = emptyTimeline(),
    p = makeProject(
      'Package',
      FACTORY_PRESETS[0],
      emptyPhrase(),
      defaultMidiSettings(),
      undefined,
      undefined,
      undefined,
      t,
    );
  const a = await storeTimelineAudio(new Blob([wave(3000, 28)]), 'A');
  p.timeline.assets = [a];
  const bundle = await exportProjectPackage(p),
    bytes = new Uint8Array(await bundle.arrayBuffer()),
    members = unzipSync(bytes);
  assert.deepEqual(
    members['audio/' + a.id + '.wav'],
    new Uint8Array(await (await readTimelineAudio(a.id)).arrayBuffer()),
  );
  assert.deepEqual(await importProjectPackage(bundle), p);
  const m1 = await inspectTimelineAudio(new Blob([wave(3011, 61)]), 'M1'),
    m2 = await inspectTimelineAudio(new Blob([wave(3041, 98)]), 'M2');
  p.timeline.assets = [m1.ref, m2.ref];
  const doc = new TextEncoder().encode(exportProject(p));
  function archive(corrupt = false) {
    return Promise.all([m1.blob.arrayBuffer(), m2.blob.arrayBuffer()]).then(
      ([one, two]) => {
        const second = new Uint8Array(two);
        if (corrupt) second[80] ^= 1;
        return new Blob([
          zipSync(
            {
              'project.json': doc,
              'manifest.json': new TextEncoder().encode(
                JSON.stringify({
                  format: 'chromaforge.package',
                  version: 1,
                  projectSha256: digest(doc),
                  audio: [m1.ref.id, m2.ref.id],
                }),
              ),
              ['audio/' + m1.ref.id + '.wav']: new Uint8Array(one),
              ['audio/' + m2.ref.id + '.wav']: second,
            },
            { level: 0 },
          ) as Uint8Array<ArrayBuffer>,
        ]);
      },
    );
  }
  await assert.rejects(importProjectPackage(await archive(true)), /integrity/);
  await assert.rejects(storedAudio(m1.ref.id), /Missing/);
  const originalGet = IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get = function (k) {
    return originalGet.call(this, k === m2.ref.id ? a.id : k);
  };
  try {
    await assert.rejects(importProjectPackage(await archive()), /conflicts/);
  } finally {
    IDBObjectStore.prototype.get = originalGet;
  }
  await assert.rejects(storedAudio(m1.ref.id), /Missing/);
  assert.deepEqual(await importProjectPackage(await archive()), p);
  await checkProjectAssets(p.timeline.assets);
  await assert.rejects(
    importProjectPackage(bundle.slice(0, bundle.size - 10)),
    /ZIP/,
  );
});

test('bundle progress is bounded, cancellation during verification or atomic commit writes no audio', async () => {
  const short = wave(3211, 53),
    long = wave(900000, 811, 2);
  const a = await inspectTimelineAudio(new Blob([short]), 'Short');
  const b = await inspectTimelineAudio(new Blob([long]), 'Long');
  const p = makeProject(
    'Cancel transfer',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
  );
  p.timeline.assets = [a.ref, b.ref];
  const document = Buffer.from(exportProject(p));
  const manifest = Buffer.from(
    JSON.stringify({
      format: 'chromaforge.package',
      version: 1,
      projectSha256: digest(document),
      audio: [a.ref.id, b.ref.id],
    }),
  );
  const zip = new Blob([
    zipSync(
      {
        'manifest.json': manifest,
        'project.json': document,
        ['audio/' + a.ref.id + '.wav']: short,
        ['audio/' + b.ref.id + '.wav']: long,
      },
      { level: 0 },
    ) as Uint8Array<ArrayBuffer>,
  ]);
  const cancelled = new AbortController(),
    scan: number[] = [];
  await assert.rejects(
    importProjectPackage(zip, {
      signal: cancelled.signal,
      onProgress(n) {
        scan.push(n);
        if (n > 0.1) cancelled.abort();
      },
    }),
    { name: 'AbortError' },
  );
  // The small first track passed validation before cancellation during track two.
  assert.ok(scan[0] === 0 && scan.at(-1)! > 0.1 && scan.at(-1)! < 0.4);
  for (const ref of p.timeline.assets)
    await assert.rejects(storedAudio(ref.id), /Missing/);

  const duringCommit = new AbortController(),
    original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (v, k) {
    const request = original.call(this, v, k);
    if (this.name === 'audio') queueMicrotask(() => duringCommit.abort());
    return request;
  };
  try {
    await assert.rejects(
      importProjectPackage(zip, { signal: duringCommit.signal }),
      { name: 'AbortError' },
    );
  } finally {
    IDBObjectStore.prototype.put = original;
  }
  for (const ref of p.timeline.assets)
    await assert.rejects(storedAudio(ref.id), /Missing/);

  const complete: number[] = [];
  await importProjectPackage(zip, { onProgress: (v) => complete.push(v) });
  assert.equal(complete[0], 0);
  assert.equal(complete.at(-1), 1);
  assert.deepEqual(
    [...complete].sort((a, b) => a - b),
    complete,
  );
  const cancelExport = new AbortController(),
    partial: number[] = [];
  await assert.rejects(
    exportProjectPackage(p, {
      signal: cancelExport.signal,
      onProgress: (n) => {
        partial.push(n);
        if (n > 0.1) cancelExport.abort();
      },
    }),
    { name: 'AbortError' },
  );
  assert.ok(partial.at(-1)! < 0.4 && !partial.includes(1));
  const output: number[] = [];
  await exportProjectPackage(p, { onProgress: (n) => output.push(n) });
  assert.equal(output[0], 0);
  assert.equal(output.at(-1), 1);
  assert.deepEqual(
    [...output].sort((a, b) => a - b),
    output,
  );
});
