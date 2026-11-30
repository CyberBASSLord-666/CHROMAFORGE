import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'fake-indexeddb/auto';
import { readTimelineAudio, selectionWav, storeTimelineAudio } from '../src/timeline/assets';
import { readWavLayout } from '../src/audio/wavInfo';

function source(channels: number, bits: number, format = 1, extended = false) {
  const rate = 37800,
    frames = 117,
    stride = (channels * bits) / 8;
  const samples = Buffer.alloc(frames * stride);
  for (let i = 0; i < samples.length; i++) samples[i] = (i * 37 + (i >> 3)) & 255;
  const fmt = Buffer.alloc(extended ? 40 : 16);
  fmt.writeUInt16LE(extended ? 65534 : format);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(rate, 4);
  fmt.writeUInt32LE(rate * stride, 8);
  fmt.writeUInt16LE(stride, 12);
  fmt.writeUInt16LE(bits, 14);
  if (extended) {
    fmt.writeUInt16LE(22, 16);
    fmt.writeUInt16LE(bits, 18);
    fmt.writeUInt32LE(3, 20);
    fmt.writeUInt32LE(format, 24);
    Buffer.from('00001000800000aa00389b71', 'hex').copy(fmt, 28);
  }
  const chunk = (label: string, bytes: Buffer) => {
    const h = Buffer.alloc(8);
    h.write(label);
    h.writeUInt32LE(bytes.length, 4);
    return Buffer.concat([h, bytes, Buffer.alloc(bytes.length & 1)]);
  };
  const chunks = Buffer.concat([
    chunk('JUNK', Buffer.from([7, 8, 9])),
    chunk('fmt ', fmt),
    chunk('data', samples),
  ]);
  const riff = Buffer.alloc(12);
  riff.write('RIFF');
  riff.writeUInt32LE(4 + chunks.length, 4);
  riff.write('WAVE', 8);
  return { blob: new Blob([riff, chunks]), samples, rate, frames, stride, fmt };
}

for (const [channels, bits, format, extended] of [
  [1, 24, 1, false],
  [2, 24, 1, true],
  [2, 32, 1, false],
  [2, 32, 3, true],
] as const) {
  test(
    'raw selection preserves ' + [channels, bits, format, extended].join('/') + ' at 37.8 kHz',
    async () => {
      const s = source(channels, bits, format, extended),
        asset = await storeTimelineAudio(s.blob, 'take.wav');
      for (const [first, end] of [
        [0, 1],
        [1, 6],
        [6, 117],
        [0, 117],
      ]) {
        const wav = await selectionWav(asset, first, end),
          layout = (await readWavLayout(wav))!;
        assert.equal(layout.bits, bits);
        assert.equal(layout.rate, s.rate);
        assert.equal(layout.channels, channels);
        const bytes = Buffer.from(await wav.arrayBuffer());
        assert.equal(bytes.readUInt32LE(4) + 8, bytes.length);
        assert.deepEqual(bytes.subarray(20, 20 + s.fmt.length), s.fmt);
        assert.deepEqual(
          bytes.subarray(layout.dataOffset, layout.dataOffset + layout.dataSize),
          s.samples.subarray(first * s.stride, end * s.stride),
        );
        if (format === 3) assert.equal(bytes.readUInt32LE(20 + s.fmt.length + 8), end - first);
        if (layout.dataSize % 2) assert.equal(bytes.at(-1), 0);
      }
      assert.deepEqual(
        await (await readTimelineAudio(asset.id)).arrayBuffer(),
        await s.blob.arrayBuffer(),
      );
      for (const [first, end] of [
        [0, 0],
        [8, 7],
        [-1, 1],
        [1.2, 3],
        [0, 118],
      ])
        await assert.rejects(() => selectionWav(asset, first, end), /complete frame/);
      await assert.rejects(
        () => selectionWav({ ...asset, sampleRate: 44100 }, 0, 1),
        /does not match/,
      );
    },
  );
}

test('legacy chunk storage without a format index exports the original frames', async () => {
  const s = source(2, 16),
    asset = await storeTimelineAudio(s.blob, 'legacy take.wav');
  const raw = await s.blob.arrayBuffer();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('chromaforge-timeline', 1);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('audio', 'readwrite'),
        store = tx.objectStore('audio');
      const get = store.get(asset.id);
      get.onsuccess = () => {
        const stored = get.result;
        delete stored.blob;
        delete stored.layout.formatChunk;
        stored.chunks = 'legacy-' + asset.id;
        store.put(raw, ['audio-bytes-v1', stored.chunks, 0]);
        store.put(stored, asset.id);
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    const bytes = Buffer.from(await (await selectionWav(asset, 9, 26)).arrayBuffer());
    assert.deepEqual(bytes.subarray(44), s.samples.subarray(9 * s.stride, 26 * s.stride));
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(() => selectionWav(asset, 9, 26, abort.signal), { name: 'AbortError' });
  } finally {
    db.close();
  }
});
