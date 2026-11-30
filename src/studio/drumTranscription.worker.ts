import { transcribeDrums } from './drumAnalysis';
import type { TimedDrumClip } from './model';
export type DrumAnalysisReply =
  | { progress: number }
  | { clip: TimedDrumClip; seconds: number }
  | { error: string };
self.onmessage = async ({data}: MessageEvent<{ blob: Blob; bpm: number; beats: number; start: number }>) => {
  try {
    const result = await transcribeDrums(data.blob, data.bpm, data.beats, data.start,
      (progress) => self.postMessage({ progress }));
    self.postMessage(result);
  } catch (error) {
    self.postMessage({error: error instanceof Error ? error.message : 'Could not analyse the drum recording.'});
  }
};
