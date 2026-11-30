import { pcm16Code } from '../audio/wav';
import { newId } from '../model/types';
import type { TimelineAsset } from './model';
import { Sha256, crcUpdate } from './digest';
export const MAX_AUDIO_BYTES = 512 * 1024 ** 2,
  MAX_AUDIO_SECONDS = 7200;
const READ_BLOCK = 1024 * 1024,
  PEAK_BINS = 512;
const AUDIO = 'audio',
  DRAFTS = 'drafts',
  PARTS = 'parts';
interface Layout {
  formatChunk?: { offset: number; bytes: number };
  offset: number;
  frameBytes: number;
  bits: number;
  format: number;
  frames: number;
  sampleRate: number;
  channels: 1 | 2;
}
export interface PreparedAudio {
  ref: TimelineAsset;
  blob: Blob;
  layout: Layout;
  crc: number;
  peaks: Float32Array;
}
const assert = (ok: unknown, message: string) => {
  if (!ok) throw Error(message);
};
let opening: Promise<IDBDatabase> | undefined;
function database() {
  if (!opening)
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      if (!globalThis.indexedDB) {
        reject(Error('Local audio storage is unavailable.'));
        return;
      }
      const req = indexedDB.open('chromaforge-timeline', 1);
      let blocked = false;
      req.onupgradeneeded = () => {
        for (const name of [AUDIO, DRAFTS, PARTS])
          if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
      };
      req.onblocked = () => {
        blocked = true;
        reject(Error('Close other CHROMAFORGE tabs to open audio storage.'));
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (blocked) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          opening = undefined;
          db.close();
        };
        db.onclose = () => {
          opening = undefined;
        };
        resolve(db);
      };
    }).catch((e) => {
      opening = undefined;
      throw e;
    });
  return opening;
}
async function transact<T>(
  stores: string[],
  mode: IDBTransactionMode,
  run: (tx: IDBTransaction, done: (value: T) => void, fail: (e: unknown) => void) => void,
): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode, {
      durability: mode === 'readwrite' ? 'strict' : 'default',
    });
    let result: T, reason: unknown;
    function abort(e: unknown) {
      reason = e;
      try {
        tx.abort();
      } catch {
        /* Transaction is already completing. */
      }
    }
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(reason || tx.error || Error('Audio storage write was interrupted.'));
    try {
      run(
        tx,
        (v) => {
          result = v;
        },
        abort,
      );
    } catch (e) {
      abort(e);
    }
  });
}
function get<T>(store: string, key: IDBValidKey) {
  return transact<T | undefined>([store], 'readonly', (tx, done) => {
    const q = tx.objectStore(store).get(key);
    q.onsuccess = () => done(q.result);
  });
}
const view = async (blob: Blob, start: number, n: number) =>
  new DataView(await blob.slice(start, start + n).arrayBuffer());
function rateChannels(rate: number, ch: number) {
  assert(
    Number.isInteger(rate) && rate >= 8000 && rate <= 192000 && (ch === 1 || ch === 2),
    'Choose mono or stereo audio between 8 and 192 kHz.',
  );
}
async function wavLayout(blob: Blob, signal?: AbortSignal): Promise<Layout> {
  assert(blob.size >= 44 && blob.size <= MAX_AUDIO_BYTES, 'Each WAV must fit within 512 MiB.');
  const head = await view(blob, 0, 12);
  assert(
    head.getUint32(0) === 0x52494646 && head.getUint32(8) === 0x57415645,
    'Choose a little-endian PCM or float WAV.',
  );
  const end = head.getUint32(4, true) + 8;
  assert(end <= blob.size && end >= 44, 'Incomplete WAV container.');
  let formatChunk: Layout['formatChunk'];
  let pos = 12,
    format = 0,
    bits = 0,
    channels = 0,
    sampleRate = 0,
    frameBytes = 0,
    offset = -1,
    length = 0,
    chunks = 0;
  while (pos + 8 <= end) {
    signal?.throwIfAborted();
    assert(++chunks <= 1024, 'Too many WAV metadata chunks.');
    const h = await view(blob, pos, 8),
      id = h.getUint32(0),
      n = h.getUint32(4, true);
    pos += 8;
    assert(pos + n <= end, 'Truncated WAV chunk.');
    if (id === 0x666d7420) {
      assert(!format && n >= 16, 'Invalid WAV format chunk.');
      formatChunk = { offset: pos - 8, bytes: 8 + n + (n % 2) };
      const f = await view(blob, pos, Math.min(40, n));
      format = f.getUint16(0, true);
      channels = f.getUint16(2, true);
      sampleRate = f.getUint32(4, true);
      frameBytes = f.getUint16(12, true);
      bits = f.getUint16(14, true);
      if (format === 65534) {
        assert(
          f.byteLength >= 40 && f.getUint16(16, true) >= 22 && f.getUint16(18, true) === bits,
          'Unsupported extended WAV layout.',
        );
        const guid = Array.from(new Uint8Array(f.buffer, 26, 14)).join(',');
        assert(guid === '0,0,0,0,16,0,128,0,0,170,0,56,155,113', 'Unknown extended WAV codec.');
        format = f.getUint16(24, true);
      }
      rateChannels(sampleRate, channels);
      assert(
        ((format === 1 && [16, 24, 32].includes(bits)) || (format === 3 && bits === 32)) &&
          frameBytes === (channels * bits) / 8 &&
          f.getUint32(8, true) === sampleRate * frameBytes,
        'Unsupported WAV encoding. Use 16/24/32-bit PCM or 32-bit float.',
      );
    }
    if (id === 0x64617461) {
      assert(offset < 0, 'Multiple WAV data chunks are unsupported.');
      offset = pos;
      length = n;
    }
    pos += n + (n % 2);
  }
  assert(
    offset >= 0 && frameBytes > 0 && length > 0 && length % frameBytes === 0,
    'Invalid WAV sample data.',
  );
  const frames = length / frameBytes;
  assert(frames / sampleRate <= MAX_AUDIO_SECONDS, 'The maximum length per take is two hours.');
  return {
    offset,
    formatChunk,
    format,
    channels: channels as 1 | 2,
    frameBytes,
    bits,
    sampleRate,
    frames,
  };
}
function sample(v: DataView, p: number, layout: Layout) {
  if (layout.format === 3) {
    const f = v.getFloat32(p, true);
    return Number.isFinite(f) ? f : 0;
  }
  if (layout.bits === 16) return v.getInt16(p, true) / 32768;
  if (layout.bits === 24) {
    const x = v.getUint16(p, true) | (v.getInt8(p + 2) << 16);
    return x / 8388608;
  }
  return v.getInt32(p, true) / 2147483648;
}
export async function inspectTimelineAudio(
  blob: Blob,
  name: string,
  options: { signal?: AbortSignal; onBytesRead?: (delta: number) => void } = {},
): Promise<PreparedAudio> {
  options.signal?.throwIfAborted();
  const layout = await wavLayout(blob, options.signal),
    hash = new Sha256(),
    peaks = new Float32Array(PEAK_BINS);
  let crc = -1;
  // Align interior block boundaries to the start of a sample frame.
  const width = Math.floor(READ_BLOCK / layout.frameBytes) * layout.frameBytes,
    last = layout.offset + layout.frames * layout.frameBytes;
  for (let p = 0; p < blob.size; ) {
    const next =
      p < layout.offset
        ? Math.min(layout.offset, p + READ_BLOCK)
        : p < last
          ? Math.min(last, p + width)
          : Math.min(blob.size, p + READ_BLOCK);
    options.signal?.throwIfAborted();
    const block = new Uint8Array(await blob.slice(p, next).arrayBuffer());
    options.signal?.throwIfAborted();
    hash.update(block);
    crc = crcUpdate(crc, block);
    if (p >= layout.offset && p < last) {
      const dv = new DataView(block.buffer);
      let frame = (p - layout.offset) / layout.frameBytes;
      for (let i = 0; i < block.length; i += layout.frameBytes, frame++) {
        const bin = Math.floor((frame * PEAK_BINS) / layout.frames);
        let level = Math.abs(sample(dv, i, layout));
        if (layout.channels === 2)
          level = Math.max(level, Math.abs(sample(dv, i + layout.bits / 8, layout)));
        if (level > peaks[bin]) peaks[bin] = Math.min(1, level);
      }
    }
    options.onBytesRead?.(next - p);
    options.signal?.throwIfAborted();
    p = next;
  }
  return {
    ref: {
      id: hash.finish(),
      name: name.trim().slice(0, 96) || 'Audio take',
      bytes: blob.size,
      sampleRate: layout.sampleRate,
      channels: layout.channels,
      frames: layout.frames,
      duration: layout.frames / layout.sampleRate,
    },
    blob: blob.slice(0, blob.size, 'audio/wav'),
    layout,
    crc: (crc ^ -1) >>> 0,
    peaks,
  };
}
export function sameAudio(a: TimelineAsset, b: TimelineAsset) {
  return (
    a.id === b.id &&
    a.bytes === b.bytes &&
    a.frames === b.frames &&
    a.channels === b.channels &&
    a.sampleRate === b.sampleRate &&
    Math.abs(a.duration - b.duration) < 1e-7
  );
}
type ChunkedAudio = Omit<PreparedAudio, 'blob'> & { chunks: string };
type StoredAudio = PreparedAudio | ChunkedAudio;
const CHUNK_KEY = 'audio-bytes-v1',
  STAGING_KEY = 'audio-staging-v1';
const chunkRange = (id: string, first = 0, last = Number.MAX_SAFE_INTEGER) =>
  IDBKeyRange.bound([CHUNK_KEY, id, first], [CHUNK_KEY, id, last]);
const blobSupport = new WeakMap<IDBDatabase, Promise<boolean>>();
async function storesBlobs() {
  const db = await database();
  let known = blobSupport.get(db);
  if (!known) {
    known = transact<void>([AUDIO], 'readwrite', (tx) => {
      const store = tx.objectStore(AUDIO),
        key = ['blob-test'];
      store.put({ blob: new Blob([new Uint8Array(1)]) }, key);
      store.delete(key);
    }).then(
      () => true,
      (error: unknown) => {
        if (
          error instanceof DOMException &&
          ['DataCloneError', 'UnknownError', 'DataError', 'NotSupportedError'].includes(error.name)
        )
          return false;
        blobSupport.delete(db);
        throw error;
      },
    );
    blobSupport.set(db, known);
  }
  return known;
}

function removeStaging(store: IDBObjectStore, id: string) {
  store.delete(chunkRange(id));
  store.delete([STAGING_KEY, id]);
}
async function stageAudio(
  value: PreparedAudio,
  id: string,
  signal?: AbortSignal,
): Promise<ChunkedAudio> {
  const { blob, ...fields } = value;
  await transact<void>([AUDIO], 'readwrite', (tx) => {
    const store = tx.objectStore(AUDIO);
    const old = store.openCursor(IDBKeyRange.bound([STAGING_KEY], [STAGING_KEY, []]));
    const cutoff = Date.now() - 86400000;
    old.onsuccess = () => {
      const cursor = old.result;
      if (!cursor) return;
      if (typeof cursor.value === 'number' && cursor.value < cutoff)
        removeStaging(store, (cursor.key as [string, string])[1]);
      cursor.continue();
    };
    store.put(Date.now(), [STAGING_KEY, id]);
  });
  for (let offset = 0; offset < blob.size; offset += READ_BLOCK) {
    signal?.throwIfAborted();
    const bytes = await blob.slice(offset, offset + READ_BLOCK).arrayBuffer();
    await transact<void>([AUDIO], 'readwrite', (tx, _, fail) => {
      signal?.throwIfAborted();
      const store = tx.objectStore(AUDIO),
        owner = store.get([STAGING_KEY, id]);
      owner.onsuccess = () => {
        if (owner.result === undefined)
          return fail(Error('Audio staging expired. Retry the import.'));
        store.put(bytes, [CHUNK_KEY, id, offset / READ_BLOCK]);
        store.put(Date.now(), [STAGING_KEY, id]);
      };
    });
  }
  return { ...fields, chunks: id };
}
// Publish all manifests and any recorder acknowledgement in one transaction.
// A failed or cancelled multi-file import leaves the previous references intact.
async function withStoredAudio(
  items: PreparedAudio[],
  publish: (records: StoredAudio[]) => Promise<void>,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  if (await storesBlobs()) return publish(items);
  const staged: string[] = [],
    records: StoredAudio[] = [];
  try {
    for (const item of new Map(items.map((item) => [item.ref.id, item])).values()) {
      const id = newId();
      staged.push(id);
      records.push(await stageAudio(item, id, signal));
    }
    signal?.throwIfAborted();
    await publish(records);
  } catch (e) {
    await transact<void>([AUDIO], 'readwrite', (tx) => {
      for (const id of staged) removeStaging(tx.objectStore(AUDIO), id);
    }).catch(() => {});
    throw e;
  }
}
function putBatch(
  tx: IDBTransaction,
  items: StoredAudio[],
  fail: (e: unknown) => void,
  repair = false,
) {
  const store = tx.objectStore(AUDIO);
  for (const value of items) {
    const q = store.get(value.ref.id);
    const owner = 'chunks' in value ? store.get([STAGING_KEY, value.chunks]) : null;
    (owner ?? q).onsuccess = () => {
      try {
        if (owner && owner.result === undefined)
          throw Error('Audio staging expired. Retry the import.');
        const existing = q.result as StoredAudio | undefined;
        if (
          existing &&
          (!existing.ref || !sameAudio(existing.ref, value.ref) || existing.crc !== value.crc)
        )
          throw Error(
            'A local audio asset conflicts with the package. Existing audio was preserved.',
          );
        if (
          repair ||
          !existing ||
          (!('chunks' in existing) && existing.blob?.size !== value.ref.bytes)
        ) {
          if (existing && 'chunks' in existing) store.delete(chunkRange(existing.chunks));
          store.put(value, value.ref.id);
          if ('chunks' in value) store.delete([STAGING_KEY, value.chunks]);
        } else if ('chunks' in value) removeStaging(store, value.chunks);
      } catch (error) {
        fail(error);
      }
    };
  }
}
export async function persistAudioBatch(
  items: PreparedAudio[],
  repair = false,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  if (!items.length) return;
  await withStoredAudio(
    items,
    (records) =>
      transact<void>([AUDIO], 'readwrite', (tx, _, fail) => {
        signal?.throwIfAborted();
        const cancel = () =>
          fail(signal?.reason ?? new DOMException('Transfer cancelled.', 'AbortError'));
        signal?.addEventListener('abort', cancel, { once: true });
        const detach = () => signal?.removeEventListener('abort', cancel);
        tx.addEventListener('complete', detach, { once: true });
        tx.addEventListener('abort', detach, { once: true });
        putBatch(tx, records, fail, repair);
      }),
    signal,
  );
}
export async function storeTimelineAudio(blob: Blob, name: string) {
  const value = await inspectTimelineAudio(blob, name);
  await persistAudioBatch([value]);
  return value.ref;
}
function requireAudio(v: StoredAudio | undefined, id: string): StoredAudio {
  if (!v || !v.ref || (!('chunks' in v) && v.blob?.size !== v.ref.bytes))
    throw Error(
      'Missing audio asset ' +
        id.slice(0, 12) +
        '. Import its portable project package to restore it.',
    );
  return v;
}
// Read manifest and slices in one snapshot, including during a concurrent repair.
// The normal decoder asks only for its source window. Whole-file export retains
// immutable Blob pieces instead of allocating one contiguous 512 MiB buffer.
async function storedSlice(id: string, offset = 0, length?: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  return transact<Blob>([AUDIO], 'readonly', (tx, done, fail) => {
    const store = tx.objectStore(AUDIO),
      request = store.get(id);
    request.onsuccess = () => {
      try {
        const v = requireAudio(request.result, id);
        const end = Math.min(v.ref.bytes, offset + (length ?? v.ref.bytes));
        if ('blob' in v) return done(v.blob.slice(offset, end, 'audio/wav'));
        if (offset >= end) return done(new Blob([]));
        let index = Math.floor(offset / READ_BLOCK);
        const last = Math.floor((end - 1) / READ_BLOCK),
          parts: Blob[] = [];
        const cursor = store.openCursor(chunkRange(v.chunks, index, last));
        cursor.onsuccess = () => {
          if (signal?.aborted) return fail(signal.reason);
          const entry = cursor.result;
          if (!entry) {
            if (index <= last)
              return fail(Error('Stored WAV is incomplete. Restore its project package.'));
            return done(new Blob(parts, { type: 'audio/wav' }));
          }
          const at = index * READ_BLOCK,
            bytes = entry.value;
          if (
            (entry.key as IDBValidKey[])[2] !== index ||
            !(bytes instanceof ArrayBuffer) ||
            bytes.byteLength !== Math.min(READ_BLOCK, v.ref.bytes - at)
          )
            return fail(Error('Stored WAV contains a damaged audio chunk.'));
          parts.push(
            new Blob([
              new Uint8Array(
                bytes,
                Math.max(0, offset - at),
                Math.min(end, at + bytes.byteLength) - Math.max(offset, at),
              ),
            ]),
          );
          index++;
          entry.continue();
        };
      } catch (error) {
        fail(error);
      }
    };
  });
}
/** Copy source frames verbatim, keeping the original format chunk and interleaved channels. */
export async function selectionWav(asset: TimelineAsset, first: number, end: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const entry = requireAudio(await get<StoredAudio>(AUDIO, asset.id), asset.id);
  assert(sameAudio(entry.ref, asset), 'Audio reference does not match the stored WAV.');
  const layout = entry.layout;
  assert(Number.isSafeInteger(first) && Number.isSafeInteger(end) &&
    first >= 0 && end <= layout.frames && end > first, 'Select at least one complete frame within the take.');
  const read = (offset: number, bytes: number): Promise<Blob> => {
    signal?.throwIfAborted();
    return 'blob' in entry ? Promise.resolve(entry.blob.slice(offset, offset + bytes))
      : storedSlice(asset.id, offset, bytes, signal);
  };
  // Keep the exact format descriptor, including extensible WAV channel routing. Source
  // markers and loops describe the original file and cannot be copied into the excerpt.
  let descriptor = layout.formatChunk;
  // Files retained by an earlier version already have a validated sample layout.
  // Locate only the format chunk that those versions did not index.
  for (let offset = 12, i = 0; !descriptor && i < 1024 && offset + 8 <= asset.bytes; i++) {
    const chunk = new DataView(await (await read(offset, 8)).arrayBuffer());
    const bytes = chunk.getUint32(4, true);
    if (chunk.getUint32(0) === 0x666d7420) {
      descriptor = { offset, bytes: 8 + bytes + (bytes & 1) };
      break;
    }
    offset += 8 + bytes + (bytes & 1);
  }
  if (!descriptor) throw Error('The source WAV format is missing. Restore the project audio.');
  const formatChunk = await read(descriptor.offset, descriptor.bytes);
  const uint32LE = (n: number) => {
    const bytes = new ArrayBuffer(4);
    new DataView(bytes).setUint32(0, n, true);
    return bytes;
  };
  const frames = end - first, bytes = frames * layout.frameBytes;
  const fact = layout.format === 3 ? new Blob(['fact', uint32LE(4), uint32LE(frames)]) : new Blob();
  const data = await read(layout.offset + first * layout.frameBytes, bytes);
  assert(data.size === bytes, 'The selected source audio is incomplete.');
  const pad = new Uint8Array(bytes & 1);
  return new Blob(['RIFF', uint32LE(4 + formatChunk.size + fact.size + 8 + bytes + pad.length),
    'WAVE', formatChunk, fact, 'data', uint32LE(bytes), data, pad], { type: 'audio/wav' });
}
export async function storedAudio(id: string): Promise<PreparedAudio> {
  const v = requireAudio(await get<StoredAudio>(AUDIO, id), id);
  if ('blob' in v) return v;
  const { chunks: _, ...fields } = v;
  return { ...fields, blob: await storedSlice(id) };
}
export async function readTimelineAudio(id: string) {
  return storedSlice(id);
}
export async function getAssetPeaks(id: string) {
  return (await get<StoredAudio>(AUDIO, id))?.peaks ?? null;
}
export async function checkProjectAssets(assets: TimelineAsset[]) {
  for (const asset of assets) {
    await transact<void>([AUDIO], 'readonly', (tx, _, fail) => {
      const store = tx.objectStore(AUDIO),
        request = store.get(asset.id);
      request.onsuccess = () => {
        try {
          const local = requireAudio(request.result, asset.id);
          assert(sameAudio(asset, local.ref), 'Stored audio does not match ' + asset.name + '.');
          if ('chunks' in local) {
            const count = store.count(chunkRange(local.chunks));
            count.onsuccess = () => {
              if (count.result !== Math.ceil(asset.bytes / READ_BLOCK))
                fail(Error('Stored WAV is incomplete. Restore its project package.'));
            };
          }
        } catch (error) {
          fail(error);
        }
      };
    });
  }
}
export async function openTimelinePCM(asset: TimelineAsset) {
  const v = requireAudio(await get<StoredAudio>(AUDIO, asset.id), asset.id);
  assert(sameAudio(v.ref, asset), 'Audio reference does not match the stored WAV.');
  return 'blob' in v
    ? wavReader((start, n) => view(v.blob, start, n), v.layout)
    : wavReader(
        async (start, n) =>
          new DataView(await (await storedSlice(asset.id, start, n)).arrayBuffer()),
        v.layout,
      );
}
export async function openTimelineAudio(asset: TimelineAsset) {
  const v = await storedAudio(asset.id);
  assert(sameAudio(v.ref, asset), 'Audio reference does not match the stored WAV.');
  return { blob: v.blob, ...wavReader((start, n) => view(v.blob, start, n), v.layout) };
}
export async function openWavBlob(blob: Blob) {
  return { blob, ...wavReader((start, n) => view(blob, start, n), await wavLayout(blob)) };
}
function wavReader(read: (start: number, n: number) => Promise<DataView>, layout: Layout) {
  async function readFrames(startFrame: number, frameCount: number) {
    assert(
      Number.isSafeInteger(startFrame) &&
        startFrame >= 0 &&
        Number.isSafeInteger(frameCount) &&
        frameCount >= 0 &&
        frameCount <= 1048576,
      'Invalid audio read window.',
    );
    const count = Math.min(frameCount, Math.max(0, layout.frames - startFrame));
    const out = Array.from({ length: layout.channels }, () => new Float32Array(count));
    if (!count) return out;
    const data = await read(
      layout.offset + startFrame * layout.frameBytes,
      count * layout.frameBytes,
    );
    for (let i = 0; i < count; i++)
      for (let ch = 0; ch < out.length; ch++)
        out[ch][i] = sample(data, i * layout.frameBytes + (ch * layout.bits) / 8, layout);
    return out;
  }
  return {
    readFrames,
    sampleRate: layout.sampleRate,
    channels: layout.channels,
    frames: layout.frames,
  };
}
export type TimelineAudioReader = Awaited<ReturnType<typeof openTimelineAudio>>;
export async function readTimelineFrames(asset: TimelineAsset, start: number, count: number) {
  return (await openTimelinePCM(asset)).readFrames(start, count);
}

export interface AudioDraftInfo {
  id: string;
  name: string;
  sampleRate: number;
  channels: 1 | 2;
  frames: number;
}
interface Draft extends AudioDraftInfo {
  parts: number;
}
const partRange = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
const activeHere = new Set<string>();
async function lease(id: string): Promise<() => Promise<void>> {
  if (activeHere.has(id)) throw Error('This take is currently recording.');
  activeHere.add(id);
  if (!globalThis.navigator?.locks)
    return async () => {
      activeHere.delete(id);
    };
  try {
    let completed: Promise<void> | undefined;
    const release = await new Promise<() => void>((resolve, reject) => {
      completed = navigator.locks
        .request('chromaforge.audio-draft.' + id, { ifAvailable: true }, async (lock) => {
          if (!lock) {
            reject(Error('This take is open in another tab.'));
            return;
          }
          await new Promise<void>((done) => resolve(done));
        })
        .then(() => {}, reject);
    });
    return async () => {
      release();
      await completed;
      activeHere.delete(id);
    };
  } catch (e) {
    activeHere.delete(id);
    throw e;
  }
}
function header(d: Pick<Draft, 'frames' | 'channels' | 'sampleRate'>) {
  const bytes = new Uint8Array(44),
    v = new DataView(bytes.buffer),
    len = d.frames * d.channels * 2;
  v.setUint32(0, 0x52494646);
  v.setUint32(4, 36 + len, true);
  v.setUint32(8, 0x57415645);
  v.setUint32(12, 0x666d7420);
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, d.channels, true);
  v.setUint32(24, d.sampleRate, true);
  v.setUint32(28, d.sampleRate * d.channels * 2, true);
  v.setUint16(32, d.channels * 2, true);
  v.setUint16(34, 16, true);
  v.setUint32(36, 0x64617461);
  v.setUint32(40, len, true);
  return bytes;
}
function deleteDraft(tx: IDBTransaction, id: string) {
  tx.objectStore(PARTS).delete(partRange(id));
  tx.objectStore(DRAFTS).delete(id);
}
// Older drafts and Blob-capable contexts keep file-backed Blob pieces. Private
// WebKit can persist the same PCM as ArrayBuffer. Decode one record per cursor
// step so finalization does not retain a full take in raw JS buffers.
function draftParts(range: IDBKeyRange) {
  return transact<Blob[]>([PARTS], 'readonly', (tx, done, fail) => {
    const parts: Blob[] = [],
      request = tx.objectStore(PARTS).openCursor(range);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return done(parts);
      if (cursor.value instanceof Blob) parts.push(cursor.value);
      else if (cursor.value instanceof ArrayBuffer) parts.push(new Blob([cursor.value]));
      else return fail(Error('A recorded part is damaged. The draft was preserved.'));
      cursor.continue();
    };
  });
}
async function finish(id: string) {
  const draft = await get<Draft | GroupDraft>(DRAFTS, id);
  if (draft && 'kind' in draft) throw Error('Recover this multichannel recording as a group.');
  if (!draft?.frames) throw Error('There are no saved frames in this take.');
  const parts = await draftParts(partRange(id));
  assert(
    parts.length === draft.parts &&
      parts.every((p) => p instanceof Blob) &&
      parts.reduce((n, p) => n + p.size, 0) === draft.frames * draft.channels * 2,
    'A recorded part is missing. The draft was preserved.',
  );
  const prepared = await inspectTimelineAudio(
    new Blob([header(draft), ...parts], { type: 'audio/wav' }),
    draft.name,
  );
  await withStoredAudio([prepared], (records) =>
    transact<void>([AUDIO, DRAFTS, PARTS], 'readwrite', (tx, _, fail) => {
      const q = tx.objectStore(DRAFTS).get(id);
      q.onsuccess = () => {
        if (q.result?.parts !== draft.parts || q.result?.frames !== draft.frames) {
          fail(Error('The draft changed. Retry recovery.'));
          return;
        }
        putBatch(tx, records, fail);
        deleteDraft(tx, id);
      };
    }),
  );
  return prepared.ref;
}
async function inactiveDrafts() {
  const all = await transact<(Draft | GroupDraft)[]>([DRAFTS], 'readonly', (tx, done) => {
    const q = tx.objectStore(DRAFTS).getAll();
    q.onsuccess = () => done(q.result);
  });
  const active = new Set(activeHere);
  if (globalThis.navigator?.locks) {
    const status = await navigator.locks.query();
    for (const item of status.held ?? [])
      if (item.name?.startsWith('chromaforge.audio-draft.'))
        active.add(item.name.slice('chromaforge.audio-draft.'.length));
  }
  return all.filter((d) => !active.has(d.id));
}
export async function recoverAudioDrafts(): Promise<AudioDraftInfo[]> {
  return (await inactiveDrafts())
    .filter((d): d is Draft => !('kind' in d))
    .map(({ parts: _, ...d }) => d);
}
export async function finishAudioDraft(id: string) {
  const unlock = await lease(id);
  try {
    return await finish(id);
  } finally {
    await unlock();
  }
}
export async function discardAudioDraft(id: string) {
  const unlock = await lease(id);
  try {
    await transact<void>([DRAFTS, PARTS], 'readwrite', (tx, _, fail) => {
      const req = tx.objectStore(DRAFTS).get(id);
      req.onsuccess = () => {
        if (req.result?.kind === 'group') {
          fail(Error('Discard this multichannel recording as a group.'));
          return;
        }
        deleteDraft(tx, id);
      };
    });
  } finally {
    await unlock();
  }
}
function encodePcmBlock(planar: Float32Array[], useBlobs: boolean): Blob | ArrayBuffer {
  const channels = planar.length;
  const frames = planar[0].length;
  const bytes = new Uint8Array(frames * channels * 2);
  const view = new DataView(bytes.buffer);
  for (let frame = 0; frame < frames; frame++) {
    for (let ch = 0; ch < channels; ch++) {
      view.setInt16((frame * channels + ch) * 2, pcm16Code(planar[ch][frame]), true);
    }
  }
  return useBlobs ? new Blob([bytes]) : bytes.buffer;
}
export interface AudioAssetWriter {
  id: string;
  append(planar: Float32Array[]): Promise<void>;
  finalize(): Promise<TimelineAsset>;
  abort(): Promise<void>;
  preserve(): Promise<void>;
}
export async function beginAudioAsset(input: {
  name: string;
  sampleRate: number;
  channels: 1 | 2;
}): Promise<AudioAssetWriter> {
  const { sampleRate, channels } = input;
  rateChannels(sampleRate, channels);
  const draft: Draft = {
    id: newId(),
    name: input.name.trim().slice(0, 96) || 'Audio take',
    sampleRate,
    channels,
    frames: 0,
    parts: 0,
  };
  const useBlobs = await storesBlobs();
  const unlock = await lease(draft.id);
  try {
    await transact<void>([DRAFTS], 'readwrite', (tx) => {
      tx.objectStore(DRAFTS).add(draft, draft.id);
    });
  } catch (e) {
    await unlock();
    throw e;
  }
  let tail = Promise.resolve(),
    closed = false,
    pendingBytes = 0,
    finishTask: Promise<TimelineAsset> | undefined,
    acceptedFrames = 0,
    failureEpoch = 0;
  const append = (planar: Float32Array[]) => {
    if (closed) return Promise.reject(Error('The recording is already closed.'));
    const count = planar[0]?.length ?? 0,
      size = count * channels * 2;
    if (
      !count ||
      planar.length !== channels ||
      planar.some((p) => !(p instanceof Float32Array) || p.length !== count)
    )
      return Promise.reject(Error('Invalid input audio block.'));
    if (
      (acceptedFrames + count) / sampleRate > MAX_AUDIO_SECONDS ||
      (acceptedFrames + count) * channels * 2 + 44 > MAX_AUDIO_BYTES
    )
      return Promise.reject(
        Error('Take reached the audio asset limit. Finish the saved recording.'),
      );
    if (pendingBytes + size > 16 * 1024 * 1024)
      return Promise.reject(Error('Disk cannot keep up with capture. Finish the partial take.'));
    const part = encodePcmBlock(planar, useBlobs);
    acceptedFrames += count;
    pendingBytes += size;
    const admittedEpoch = failureEpoch;
    tail = tail
      .catch(() => {})
      .then(async () => {
        if (admittedEpoch !== failureEpoch)
          throw Error('An earlier audio block failed. Retry the queued blocks in order.');
        const next = {
          ...draft,
          frames: draft.frames + count,
          parts: draft.parts + 1,
        };
        assert(next.parts <= 200000, 'Too many recording blocks. Finalize the current take.');
        await transact<void>([DRAFTS, PARTS], 'readwrite', (tx, _, fail) => {
          const meta = tx.objectStore(DRAFTS),
            q = meta.get(draft.id);
          q.onsuccess = () => {
            if (q.result?.parts !== draft.parts) {
              fail(Error('The recording draft was modified elsewhere.'));
              return;
            }
            tx.objectStore(PARTS).add(part, [draft.id, draft.parts]);
            meta.put(next, draft.id);
          };
        });
        Object.assign(draft, next);
      })
      .catch((e) => {
        acceptedFrames -= count;
        if (admittedEpoch === failureEpoch) failureEpoch++;
        throw e;
      })
      .finally(() => {
        pendingBytes -= size;
      });
    return tail;
  };
  return {
    id: draft.id,
    append,
    finalize() {
      if (finishTask) return finishTask;
      if (closed) return Promise.reject(Error('The take is closed.'));
      closed = true;
      finishTask = tail
        .then(() => finish(draft.id))
        .then(
          async (ref) => {
            await unlock();
            return ref;
          },
          (e) => {
            closed = false;
            finishTask = undefined;
            throw e;
          },
        );
      return finishTask;
    },
    async abort() {
      if (closed) return;
      closed = true;
      try {
        await tail.catch(() => {});
        await transact<void>([DRAFTS, PARTS], 'readwrite', (tx) => deleteDraft(tx, draft.id));
      } finally {
        await unlock();
      }
    },
    async preserve() {
      if (closed) return;
      closed = true;
      try {
        await tail.catch(() => {});
      } finally {
        await unlock();
      }
    },
  };
}

export interface TakeGroupLane {
  name: string;
  channels: 1 | 2;
  target: string | null;
  label: string;
}
export interface GroupedTake {
  asset: TimelineAsset;
  target: string | null;
  label: string;
}
export interface GroupDraftInfo {
  id: string;
  name: string;
  frames: number;
  sampleRate: number;
  lanes: number;
}
interface GroupDraft extends Omit<GroupDraftInfo, 'lanes'> {
  kind: 'group';
  lanes: TakeGroupLane[];
  parts: number;
  receipt?: GroupedTake[];
}
export interface AudioGroupWriter {
  id: string;
  append(planar: Float32Array[]): Promise<void>;
  finalize(): Promise<GroupedTake[]>;
  preserve(): Promise<void>;
  abort(): Promise<void>;
}
const maxGroupBytes = 1792 * 1024 * 1024;
async function readGroup(id: string) {
  const row = await get<GroupDraft>(DRAFTS, id);
  if (row?.kind !== 'group') throw Error('The grouped recording is unavailable.');
  return row;
}
export async function recoverAudioTakeGroups(): Promise<GroupDraftInfo[]> {
  return (await inactiveDrafts())
    .filter((r): r is GroupDraft => 'kind' in r && r.kind === 'group')
    .map(({ id, name, frames, sampleRate, lanes }) => ({
      id,
      name,
      frames,
      sampleRate,
      lanes: lanes.length,
    }));
}
async function finishGroup(id: string): Promise<GroupedTake[]> {
  const draft = await readGroup(id);
  if (draft.receipt) return draft.receipt;
  if (!draft.frames) throw Error('There are no saved frames in this group.');
  const prepared: PreparedAudio[] = [];
  for (const [i, lane] of draft.lanes.entries()) {
    const parts = await draftParts(IDBKeyRange.bound([id, i, 0], [id, i, Number.MAX_SAFE_INTEGER]));
    assert(
      parts.length === draft.parts &&
        parts.every((p) => p instanceof Blob) &&
        parts.reduce((n, p) => n + p.size, 0) === draft.frames * lane.channels * 2,
      'A recorded channel block is missing. The group was preserved.',
    );
    // Blob concatenation retains immutable backing storage. Inspection reads
    // bounded windows, and each lane finishes hashing before the next starts.
    const blob = new Blob(
      [
        header({
          frames: draft.frames,
          channels: lane.channels,
          sampleRate: draft.sampleRate,
        }),
        ...parts,
      ],
      { type: 'audio/wav' },
    );
    prepared.push(await inspectTimelineAudio(blob, lane.name));
  }
  const takes = prepared.map(({ ref }, i) => ({
    asset: ref,
    target: draft.lanes[i].target,
    label: draft.lanes[i].label,
  }));
  await withStoredAudio(prepared, (records) =>
    transact<void>([AUDIO, DRAFTS, PARTS], 'readwrite', (tx, _, fail) => {
      const store = tx.objectStore(DRAFTS),
        req = store.get(id);
      req.onsuccess = () => {
        if (
          req.result?.kind !== 'group' ||
          req.result.parts !== draft.parts ||
          req.result.frames !== draft.frames ||
          req.result.receipt
        ) {
          fail(Error('The recording group changed. Retry recovery.'));
          return;
        }
        putBatch(tx, records, fail);
        tx.objectStore(PARTS).delete(partRange(id));
        store.put({ ...draft, receipt: takes }, id);
      };
    }),
  );
  return takes;
}
export async function finishAudioTakeGroup(id: string): Promise<GroupedTake[]> {
  const release = await lease(id);
  try {
    return await finishGroup(id);
  } finally {
    await release();
  }
}
async function removeGroup(id: string, requireReceipt = false) {
  const release = await lease(id);
  try {
    await transact<void>([DRAFTS, PARTS], 'readwrite', (tx, _, fail) => {
      const req = tx.objectStore(DRAFTS).get(id);
      req.onsuccess = () => {
        if (!req.result) return;
        if (req.result.kind !== 'group' || (requireReceipt && !req.result.receipt)) {
          fail(Error('Finish this group before acknowledging it.'));
          return;
        }
        deleteDraft(tx, id);
      };
    });
  } finally {
    await release();
  }
}
/** Acknowledge only after project placement was saved. Published content
 * hashes may already be referenced by another project and remain intact. */
export const ackAudioTakeGroup = (id: string) => removeGroup(id, true);
export const discardAudioTakeGroup = (id: string) => removeGroup(id);

export async function beginAudioTakeGroup({
  sampleRate,
  lanes,
}: {
  sampleRate: number;
  lanes: TakeGroupLane[];
}): Promise<AudioGroupWriter> {
  if (!Array.isArray(lanes) || lanes.length < 1 || lanes.length > 16)
    throw Error('Choose between one and sixteen recording lanes.');
  const routes = lanes.map((lane, i) => {
    rateChannels(sampleRate, lane.channels);
    if (
      typeof lane.name !== 'string' ||
      typeof lane.label !== 'string' ||
      (lane.target !== null &&
        (typeof lane.target !== 'string' || !lane.target || lane.target.length > 128))
    )
      throw Error('Invalid recording route.');
    return {
      ...lane,
      name: lane.name.trim().slice(0, 96) || 'Take ' + (i + 1),
      label: lane.label.trim().slice(0, 96) || 'Input ' + (i + 1),
    };
  });
  const channels = routes.reduce((n, l) => n + l.channels, 0);
  const draft: GroupDraft = {
    id: newId(),
    kind: 'group',
    sampleRate,
    frames: 0,
    parts: 0,
    lanes: routes,
    name: routes
      .map((l) => l.name)
      .join(' + ')
      .slice(0, 128),
  };
  const useBlobs = await storesBlobs();
  const release = await lease(draft.id);
  try {
    await transact<void>([DRAFTS], 'readwrite', (tx) => {
      tx.objectStore(DRAFTS).add(draft, draft.id);
    });
  } catch (e) {
    await release();
    throw e;
  }
  let closed = false,
    reserved = 0,
    buffered = 0,
    epoch = 0,
    tail = Promise.resolve(),
    finalizing: Promise<GroupedTake[]> | undefined;
  const append = (planar: Float32Array[]): Promise<void> => {
    if (closed) return Promise.reject(Error('The recording group is closed.'));
    const count = planar[0]?.length ?? 0,
      bytes = count * channels * 2;
    if (
      !count ||
      planar.length !== channels ||
      planar.some((a) => !(a instanceof Float32Array) || a.length !== count)
    )
      return Promise.reject(Error('Invalid multichannel audio block.'));
    const total = reserved + count;
    if (
      total / sampleRate > MAX_AUDIO_SECONDS ||
      total * channels * 2 + 44 * routes.length > maxGroupBytes ||
      routes.some((l) => total * l.channels * 2 + 44 > MAX_AUDIO_BYTES)
    )
      return Promise.reject(Error('Group reached its audio limit. Finish the saved take.'));
    if (buffered + bytes > 16 * 1024 * 1024)
      return Promise.reject(Error('Disk cannot keep up with capture. Finish the partial take.'));
    let index = 0;
    const blobs = routes.map((r) => {
      const start = index;
      index += r.channels;
      return encodePcmBlock(planar.slice(start, index), useBlobs);
    });
    const admitted = epoch;
    buffered += bytes;
    reserved += count;
    tail = tail
      .catch(() => {})
      .then(async () => {
        if (epoch !== admitted)
          throw Error('An earlier block failed. Retry the group blocks in order.');
        assert(draft.parts < 200000, 'Too many recording blocks. Finish the current group.');
        const next = { ...draft, frames: draft.frames + count, parts: draft.parts + 1 };
        await transact<void>([DRAFTS, PARTS], 'readwrite', (tx, _, fail) => {
          const meta = tx.objectStore(DRAFTS),
            req = meta.get(draft.id);
          req.onsuccess = () => {
            if (
              req.result?.parts !== draft.parts ||
              req.result?.kind !== 'group' ||
              req.result.receipt
            ) {
              fail(Error('The recording group changed in another tab.'));
              return;
            }
            const parts = tx.objectStore(PARTS);
            blobs.forEach((b, lane) => parts.add(b, [draft.id, lane, draft.parts]));
            meta.put(next, draft.id);
          };
        });
        draft.frames = next.frames;
        draft.parts = next.parts;
      })
      .catch((e) => {
        reserved -= count;
        if (admitted === epoch) epoch++;
        throw e;
      })
      .finally(() => {
        buffered -= bytes;
      });
    return tail;
  };
  return {
    id: draft.id,
    append,
    finalize() {
      if (finalizing) return finalizing;
      if (closed) return Promise.reject(Error('The recording group is closed.'));
      closed = true;
      finalizing = tail
        .then(() => finishGroup(draft.id))
        .then(
          async (result) => {
            await release();
            return result;
          },
          (e) => {
            closed = false;
            finalizing = undefined;
            throw e;
          },
        );
      return finalizing;
    },
    async preserve() {
      if (closed) return;
      closed = true;
      try {
        await tail.catch(() => {});
      } finally {
        await release();
      }
    },
    async abort() {
      if (closed) return;
      closed = true;
      try {
        await tail.catch(() => {});
        await transact<void>([DRAFTS, PARTS], 'readwrite', (tx) => deleteDraft(tx, draft.id));
      } finally {
        await release();
      }
    },
  };
}
