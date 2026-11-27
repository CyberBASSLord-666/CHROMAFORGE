import { beginAudioAsset, storeTimelineAudio } from './assets';
const maxEncodedBytes = 20 * 1024 * 1024;
const maxDecodedSeconds = 120;
function mediaDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const audio = new Audio();
    const url = URL.createObjectURL(file);
    const finish = (duration?: number) => {
      clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      if (duration !== undefined && Number.isFinite(duration) && duration > 0) resolve(duration);
      else
        reject(
          Error('The browser could not read this audio file. Export it as PCM WAV and try again.'),
        );
    };
    const timer = setTimeout(() => finish(), 10000);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => finish(audio.duration);
    audio.onerror = () => finish();
    audio.src = url;
  });
}
export async function importAudioTake(file: File) {
  const signature = new TextDecoder().decode(await file.slice(0, 12).arrayBuffer());
  if (
    file.name.toLowerCase().endsWith('.wav') ||
    (signature.startsWith('RIFF') && signature.endsWith('WAVE'))
  )
    return storeTimelineAudio(file, file.name);
  const limit = 'For files over two minutes or 20 MiB, import PCM WAV.';
  if (file.size > maxEncodedBytes) throw Error(limit);
  if ((await mediaDuration(file)) > maxDecodedSeconds) throw Error(limit);
  const off = new OfflineAudioContext(2, 1, 48000);
  let pcm: AudioBuffer;
  try {
    pcm = await off.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw Error('This audio codec could not be decoded. Export PCM WAV and try again.');
  }
  if (pcm.duration > maxDecodedSeconds || pcm.numberOfChannels > 2)
    throw Error('Import mono or stereo audio. ' + limit);
  const channels = pcm.numberOfChannels as 1 | 2;
  const writer = await beginAudioAsset({ name: file.name, sampleRate: pcm.sampleRate, channels });
  try {
    const inputs = Array.from({ length: channels }, (_, c) => pcm.getChannelData(c));
    for (let offset = 0; offset < pcm.length; offset += 32768)
      await writer.append(inputs.map((input) => input.subarray(offset, offset + 32768)));
    return await writer.finalize();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}
