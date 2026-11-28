import { readGrooveAttacks } from './audioGroove';
self.onmessage = async (event: MessageEvent<File>) => {
  try {
    self.postMessage({ attacks: await readGrooveAttacks(event.data) });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Could not read the rhythm.' });
  }
};
