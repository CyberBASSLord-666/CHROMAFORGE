import { openTimelineAudio } from './assets';
import { MIX_RATE, TimelineMixer } from './dsp';
import type { TimelineState } from './model';

let mixer: TimelineMixer;
self.onmessage = async ({
  data,
}: {
  data: { timeline?: TimelineState; trackId?: string; start: number; count: number };
}) => {
  try {
    if (data.timeline) {
      mixer = new TimelineMixer(data.timeline, MIX_RATE, openTimelineAudio, data.trackId);
      self.postMessage({ ready: true });
    } else {
      const pcm = await mixer.read(data.start, data.count);
      self.postMessage({ pcm }, { transfer: pcm.map((row) => row.buffer) });
    }
  } catch (e) {
    self.postMessage({
      error: e instanceof Error ? e.message : 'Timeline audio could not be rendered.',
    });
  }
};
