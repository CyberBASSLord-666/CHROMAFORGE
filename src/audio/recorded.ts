import {
  decodeUserSample,
  parseUserInstrument,
  userInstrumentId,
  type UserInstrument,
  type UserSample,
} from '../model/userInstrument';
import { recordedBankInfo, type RecordedBank } from '../model/recorded';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_BANK_BYTES = 16 * 1024 * 1024;

interface RecordedTake {
  rate: number;
  pcm: Int16Array<ArrayBuffer>;
  right?: Int16Array<ArrayBuffer>;
}

export function decodeRecordedPCM(bytes: Uint8Array): RecordedTake {
  const bad = () => new Error('Invalid recorded instrument audio. Expected a mono 16-bit PCM WAV.');
  if (bytes.length < 44 || bytes.length > MAX_FILE_BYTES) throw bad();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (i: number) => String.fromCharCode(...bytes.subarray(i, i + 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw bad();
  const end = view.getUint32(4, true) + 8;
  if (end > bytes.length) throw bad();
  let rate = 0,
    data = 0,
    frames = 0;
  for (let i = 12; i + 8 <= end; ) {
    const length = view.getUint32(i + 4, true),
      offset = i + 8;
    if (length > end - offset) throw bad();
    if (tag(i) === 'fmt ') {
      if (
        length < 16 ||
        view.getUint16(offset, true) !== 1 ||
        view.getUint16(offset + 2, true) !== 1 ||
        view.getUint16(offset + 12, true) !== 2 ||
        view.getUint16(offset + 14, true) !== 16
      )
        throw bad();
      rate = view.getUint32(offset + 4, true);
    } else if (tag(i) === 'data') {
      if (length % 2 || frames) throw bad();
      data = offset;
      frames = length / 2;
    }
    i = offset + length + (length % 2);
  }
  if (frames < 2 || rate < 8000 || rate > 96000) throw bad();
  const pcm = new Int16Array(frames);
  for (let i = 0; i < frames; i++) pcm[i] = view.getInt16(data + i * 2, true);
  return { rate, pcm };
}

async function fetchRecording(file: string): Promise<Uint8Array> {
  const url = new URL(file, document.baseURI);
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!response.ok)
    throw new Error('Could not load the recorded instrument (' + response.status + ').');
  if (Number(response.headers.get('Content-Length')) > MAX_FILE_BYTES)
    throw new Error('Recorded instrument file is too large.');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Recorded instrument download was empty.');
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.length;
      if (length > MAX_FILE_BYTES) {
        await reader.cancel();
        throw new Error('Recorded instrument file is too large.');
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let i = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, i);
    i += chunk.length;
  }
  return bytes;
}

export async function readRecordedBank(
  bank: RecordedBank,
  read: (file: string) => Promise<Uint8Array> = fetchRecording,
) {
  const files = [...new Set(bank.zones.flatMap((zone) => zone.files))];
  if (!files.length || files.length > 128) throw new Error('Invalid recorded instrument catalog.');
  const takes = new Map<string, RecordedTake>();
  let next = 0,
    total = 0,
    failed = false;
  async function load() {
    try {
      while (next < files.length && !failed) {
        const path = files[next++];
        const bytes = await read(path);
        total += bytes.length;
        if (total > MAX_BANK_BYTES) throw new Error('Recorded instrument bank is too large.');
        takes.set(path, decodeRecordedPCM(bytes));
      }
    } catch (error) {
      failed = true;
      throw error;
    }
  }
  const workers = await Promise.allSettled(Array.from({ length: Math.min(4, files.length) }, load));
  for (const result of workers) if (result.status === 'rejected') throw result.reason;
  return {
    id: bank.id,
    zones: bank.zones.map(({ files, ...zone }) => ({
      ...zone,
      takes: files.map((path) => takes.get(path)!),
    })),
  };
}

type LoadedBank = Awaited<ReturnType<typeof readRecordedBank>>;
const downloads = new Map<string, Promise<LoadedBank>>();

const customDownloads = new WeakMap<UserInstrument, LoadedBank>();
const decodedTakes = new WeakMap<UserSample, RecordedTake>();

export function loadRecordedBank(id: string, source?: UserInstrument): Promise<LoadedBank> {
  if (source) {
    try {
      const bank = parseUserInstrument(source);
      if (userInstrumentId(bank) !== id)
        throw Error('The recordings disagree with the instrument ID.');
      let loaded = customDownloads.get(bank);
      if (!loaded) {
        const pcm = new Map(
          bank.samples.map((s) => {
            let take = decodedTakes.get(s);
            if (!take) {
              take = decodeUserSample(s);
              decodedTakes.set(s, take);
            }
            return [s.id, take] as const;
          }),
        );
        loaded = {
          id,
          zones: bank.zones.map(({ sampleIds, ...zone }) => ({
            ...zone,
            takes: sampleIds.map((key) => pcm.get(key)!),
          })),
        };
        customDownloads.set(bank, loaded);
      }
      return Promise.resolve(loaded);
    } catch (error) {
      return Promise.reject(error);
    }
  }
  const pending = downloads.get(id);
  if (pending) return pending;
  const bank = recordedBankInfo(id);
  if (!bank) return Promise.reject(new Error('Unknown recorded instrument bank.'));
  const download = readRecordedBank(bank).catch((error) => {
    downloads.delete(id);
    throw error;
  });
  downloads.set(id, download);
  return download;
}

// Different players can prepare banks in the same context. Keep each song's sources
// available until its strips adopt their immutable PCM or the song is disposed.
const retained = new WeakMap<BaseAudioContext, Map<object, readonly string[]>>();
export function retainRecordedBanks(ctx: BaseAudioContext, owner: object, banks: readonly string[]) {
  let owners = retained.get(ctx);
  if (!banks.length) {
    owners?.delete(owner);
    return;
  }
  if (!owners) retained.set(ctx, (owners = new Map()));
  owners.set(owner, banks);
}

const installing = new WeakMap<BaseAudioContext, Map<string, Promise<void>>>();
const installed = new WeakMap<BaseAudioContext, Set<string>>();
export function recordedBankReady(ctx: BaseAudioContext, id: string) {
  return installed.get(ctx)?.has(id) ?? false;
}

export function prepareRecordedBank(
  ctx: BaseAudioContext,
  id: string,
  source?: UserInstrument,
): Promise<void> {
  let jobs = installing.get(ctx);
  if (!jobs) installing.set(ctx, (jobs = new Map()));
  const existing = jobs.get(id);
  if (existing) return existing;
  const job = loadRecordedBank(id, source)
    .then(async (bank) => {
      // Transfer a context-owned copy. All tracks in that worklet share the same
      // immutable PCM. Offline exports keep their own lifetime and sample rate.
      const node = new AudioWorkletNode(ctx, 'chromaforge-recorded-bank', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await new Promise<void>((resolve, reject) => {
          timeout = setTimeout(
            () => reject(new Error('Recorded instrument preparation timed out.')),
            15000,
          );
          node.onprocessorerror = () =>
            reject(new Error('Recorded instrument preparation failed.'));
          node.port.onmessage = ({ data }) => {
            if (data === id) return resolve();
            if (data?.id === id && Array.isArray(data.evicted)) {
              for (const key of data.evicted) {
                installed.get(ctx)?.delete(key);
                jobs.delete(key);
              }
              resolve();
            } else reject(new Error('Recorded instrument could not be installed.'));
          };
          const buffers: ArrayBuffer[] = [];
          const copies = new Map<RecordedTake, RecordedTake>();
          const zones = bank.zones.map((zone) => ({
            ...zone,
            takes: zone.takes.map((take) => {
              let copy = copies.get(take);
              if (!copy) {
                copy = { rate: take.rate, pcm: take.pcm.slice() };
                buffers.push(copy.pcm.buffer);
                if (take.right) {
                  copy.right = take.right.slice();
                  buffers.push(copy.right.buffer);
                }
                copies.set(take, copy);
              }
              return copy;
            }),
          }));
          const keep = [...new Set([...(retained.get(ctx)?.values() ?? [])].flat())];
          node.port.postMessage({ id, zones, keep }, buffers);
        });
        let ids = installed.get(ctx);
        if (!ids) installed.set(ctx, (ids = new Set()));
        ids.add(id);
      } finally {
        clearTimeout(timeout);
        node.onprocessorerror = null;
        node.port.close();
        node.disconnect();
      }
    })
    .catch((error) => {
      jobs.delete(id);
      throw error;
    });
  jobs.set(id, job);
  return job;
}
