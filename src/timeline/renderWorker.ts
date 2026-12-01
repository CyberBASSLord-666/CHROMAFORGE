import { openTimelinePCM } from './assets';
import { MIX_RATE, TimelineMixer } from './dsp';
import type { TimelineState } from './model';

let mixer: TimelineMixer;
self.onmessage = async ({
  data,
}: {
  data: { timeline?: TimelineState; trackId?: string; sampleRate?: number; start: number; count: number; separate?: boolean };
}) => {
  try {
    if (data.timeline) {
      const rate = data.sampleRate ?? MIX_RATE;
      if (!Number.isInteger(rate) || rate < 8000 || rate > 384000)
        throw Error('Choose a supported Timeline output sample rate.');
      mixer = new TimelineMixer(data.timeline, rate, openTimelinePCM, data.trackId);
      self.postMessage({ ready: true });
    } else {
      const pcm = data.separate ? await mixer.readTracks(data.start, data.count) : await mixer.read(data.start, data.count);
      const rows = Array.isArray(pcm) ? pcm : Object.values(pcm).flat();
      self.postMessage({ pcm }, { transfer: rows.map((row) => row.buffer) });
    }
  } catch (e) {
    self.postMessage({
      error: e instanceof Error ? e.message : 'Timeline audio could not be rendered.',
    });
  }
};
