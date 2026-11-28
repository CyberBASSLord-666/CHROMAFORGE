export const PICTURE_RATES = [24, 25, 30, 50, 60, 24000 / 1001, 30000 / 1001, 60000 / 1001];
export interface PictureReference {
  name: string;
  bytes: number;
  digest: string;
  fps: number;
}
export function parsePicture(value: unknown): PictureReference {
  const p = value as PictureReference;
  if (
    !p ||
    typeof p !== 'object' ||
    typeof p.name !== 'string' ||
    !p.name.trim() ||
    p.name.length > 255 ||
    !Number.isSafeInteger(p.bytes) ||
    p.bytes <= 0 ||
    p.bytes > 4 * 1024 ** 3 ||
    typeof p.digest !== 'string' ||
    !/^[a-f0-9]{64}$/.test(p.digest) ||
    !PICTURE_RATES.includes(p.fps)
  )
    throw Error('Invalid reference video. Choose a video up to 4 GiB and a supported frame rate.');
  return { name: p.name, bytes: p.bytes, digest: p.digest, fps: p.fps };
}
export async function identifyPicture(
  file: File,
  signal: AbortSignal,
  progress: (fraction: number) => void,
) {
  if (!file.size || file.size > 4 * 1024 ** 3) throw Error('Choose a video up to 4 GiB.');
  signal.throwIfAborted();
  return new Promise<string>((resolve, reject) => {
    const worker = new Worker(new URL('./pictureHash.worker.ts', import.meta.url), {
      type: 'module',
    });
    const close = () => {
      worker.terminate();
      signal.removeEventListener('abort', cancel);
    };
    const cancel = () => {
      close();
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = () => {
      close();
      reject(Error('Could not check the video on this device.'));
    };
    worker.onmessage = (
      event: MessageEvent<{ digest?: string; progress?: number; error?: string }>,
    ) => {
      if (event.data.progress !== undefined) {
        progress(event.data.progress);
        return;
      }
      close();
      if (event.data.digest) resolve(event.data.digest);
      else reject(Error(event.data.error || 'Could not verify the source video.'));
    };
    worker.postMessage(file);
  });
}
