import { newId } from '../model/types';
import { inspectTimelineAudio, persistAudioBatch, type PreparedAudio } from './assets';
import { MAX_INPUT_CHANNELS, placeInputGroup } from './inputRouting';
import { TIMELINE_LIMITS, type TimelineState } from './model';

export async function importAlignedStems(
  files: readonly File[],
  timeline: TimelineState,
  beat: number,
  signal: AbortSignal,
  progress: (read: number, total: number, fileName: string) => void,
) {
  signal.throwIfAborted();
  if (files.length < 2 || files.length > MAX_INPUT_CHANNELS)
    throw Error(`Choose between 2 and ${MAX_INPUT_CHANNELS} aligned WAV files.`);
  if (timeline.tracks.length + files.length > TIMELINE_LIMITS.tracks)
    throw Error(`These stems need ${files.length} free Timeline tracks.`);
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const total = sorted.reduce((bytes, file) => bytes + file.size, 0);
  const prepared: PreparedAudio[] = [];
  let read = 0;
  for (const file of sorted) {
    try {
      progress(read, total, file.name);
      const item = await inspectTimelineAudio(file, file.name, {
        signal,
        onBytesRead(delta) {
          read += delta;
          progress(read, total, file.name);
        },
      });
      const first = prepared[0]?.ref;
      if (first && (item.ref.frames !== first.frames || item.ref.sampleRate !== first.sampleRate))
        throw Error('Export every stem over the same time range at the same sample rate, including leading silence.');
      prepared.push(item);
    } catch (error) {
      signal.throwIfAborted();
      throw Error(`${file.name}: ${(error as Error).message}`);
    }
  }
  const placements = prepared.map(({ ref }, i) => ({
    asset: ref,
    target: null,
    label: sorted[i].name.replace(/\.wav$/i, '').trim().slice(0, 160) || 'Audio stem',
  }));
  const next = placeInputGroup(timeline, placements, beat, newId());
  progress(total, total, '');
  await persistAudioBatch(prepared, false, signal);
  signal.throwIfAborted();
  return next;
}
