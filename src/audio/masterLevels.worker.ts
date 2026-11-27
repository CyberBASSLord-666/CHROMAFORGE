import { measureMasterLevels } from './masterLevels';

self.onmessage = async (event: MessageEvent<Blob>) => {
  try {
    const result = await measureMasterLevels(event.data, (percent) =>
      self.postMessage({ percent }),
    );
    self.postMessage({ result });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Could not analyze this WAV.' });
  }
};
