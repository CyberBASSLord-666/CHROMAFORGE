import { processTakeWav, type SampleProcess } from './processTake';
import { inspectTimelineAudio } from './assets';

self.onmessage = async ({
  data,
}: MessageEvent<{
  source: Blob;
  first: number;
  last: number;
  operation: SampleProcess;
  target: number;
  name: string;
}>) => {
  try {
    const copy = await processTakeWav(
      data.source,
      data.first,
      data.last,
      data.operation,
      data.target,
    );
    const audio = await inspectTimelineAudio(copy, data.name);
    self.postMessage({ audio });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Audio processing failed.' });
  }
};
