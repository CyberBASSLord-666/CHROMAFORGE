import { encodeWav, wavFrameBytes, type WavPrecision } from '../audio/wav';
import { storedZip, type StoredEntry } from '../audio/storedZip';
import { crcUpdate } from '../timeline/digest';

export const BOUNCE_RATE = 44100;
export const MAX_BOUNCE_SECONDS = 20 * 60;
export const MAX_STEM_ZIP_BYTES = 1024 ** 3;
export const bounceDurationLimit = 'Studio can render up to 20 minutes including the effects tail.';
export const stemZipLimit = 'These stems exceed the 1 GiB ZIP limit. Export individual track WAVs.';

export function bounceFrames(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0)
    throw Error('The arrangement must contain time to render.');
  if (seconds > MAX_BOUNCE_SECONDS) throw Error(bounceDurationLimit);
  return Math.ceil(seconds * BOUNCE_RATE);
}
export function stemZipBytes(frames: number, names: string[]) {
  const encoder = new TextEncoder();
  return names.reduce(
    (total, name) => total + 58 + frames * 8 + 76 + encoder.encode(name).length * 2,
    22,
  );
}
/** CRC reads only a 1 MiB window. WAV payloads remain Blob-backed from rendering through download. */
export async function stemEntry(
  name: string,
  data: Blob,
  signal: AbortSignal,
  progress: (fraction: number) => void,
): Promise<StoredEntry> {
  let crc = -1;
  for (let pos = 0; pos < data.size; pos += 1024 * 1024) {
    signal.throwIfAborted();
    const bytes = new Uint8Array(await data.slice(pos, pos + 1024 * 1024).arrayBuffer());
    signal.throwIfAborted();
    crc = crcUpdate(crc, bytes);
    progress((pos + bytes.length) / data.size);
  }
  return { name, data, crc: (crc ^ -1) >>> 0 };
}
export const stemZip = (files: StoredEntry[]) => storedZip(files, MAX_STEM_ZIP_BYTES, stemZipLimit);

export const bounceModule = new URL('./bounce-processor.js', import.meta.url).href;
/** Capture both output channels before a silent mono OfflineAudioContext destination.
 * The native output buffer only advances the shared clock. Its samples are never copied to JS. */
export class BounceCapture {
  readonly node: AudioWorkletNode;
  private blocks: Blob[] = [];
  private bytes = 0;
  private done: Promise<void>;
  private finish: () => void = () => {};
  private fail: (e: Error) => void = () => {};
  private error?: Error;
  constructor(
    ctx: OfflineAudioContext,
    frames: number,
    private format: WavPrecision,
    skipFrames = 0,
    protect = false,
  ) {
    const frameBytes = wavFrameBytes(format);
    const expectedBytes = (frames - skipFrames) * frameBytes;
    if (
      !Number.isSafeInteger(frames) ||
      !Number.isSafeInteger(skipFrames) ||
      skipFrames < 0 ||
      skipFrames >= frames
    )
      throw Error('The export must contain at least one complete stereo frame.');
    this.node = new AudioWorkletNode(ctx, 'chromaforge-offline-wav', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 2,
      channelCountMode: 'explicit',
      processorOptions: { frames, format, skipFrames, ...(protect ? { protect: true } : {}) },
    });
    this.done = new Promise((ok, no) => {
      this.finish = ok;
      this.fail = no;
    });
    void this.done.catch(() => {});
    this.node.port.onmessage = ({ data }) => {
      if (this.error) return;
      // A render document has its own ArrayBuffer constructor. Worklet messages
      // are either transferred PCM buffers or the final 'done' marker.
      if (Object.prototype.toString.call(data) === '[object ArrayBuffer]') {
        this.bytes += data.byteLength;
        if (this.bytes > expectedBytes || data.byteLength % frameBytes)
          return this.reject(Error('The renderer returned excess PCM data.'));
        this.blocks.push(new Blob([data]));
      } else if (data === 'done') {
        if (this.bytes === expectedBytes) this.finish();
        else this.reject(Error('The renderer returned an incomplete WAV.'));
      }
    };
    this.node.onprocessorerror = () =>
      this.reject(Error('The audio encoder stopped unexpectedly.'));
    this.node.connect(ctx.destination);
  }
  private reject(e: Error) {
    this.error = e;
    this.fail(e);
  }
  check() {
    if (this.error) throw this.error;
  }
  async result(signal?: AbortSignal) {
    signal?.throwIfAborted();
    const cancel = () => this.reject(new DOMException('Export cancelled.', 'AbortError'));
    signal?.addEventListener('abort', cancel, { once: true });
    // In a working context the terminal port message is already in the event queue.
    const watchdog = setTimeout(
      () =>
        this.reject(Error('The browser did not finish encoding this WAV. Try the export again.')),
      10000,
    );
    try {
      await this.done;
      signal?.throwIfAborted();
      return encodeWav(this.blocks, BOUNCE_RATE, this.format);
    } finally {
      clearTimeout(watchdog);
      signal?.removeEventListener('abort', cancel);
    }
  }
  dispose() {
    this.node.onprocessorerror = null;
    this.node.port.onmessage = null;
    this.node.port.close();
    this.node.disconnect();
    this.blocks = [];
  }
}
