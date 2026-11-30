import { readSfzPack } from './sfzPack';

self.onmessage = async (event: MessageEvent<Blob>) => {
  try {
    self.postMessage({ instrument: await readSfzPack(event.data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Could not read the sample pack.' });
  }
};
