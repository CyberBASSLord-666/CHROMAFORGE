import { Sha256 } from './digest';
self.onmessage = async (event: MessageEvent<File>) => {
  try {
    const file = event.data;
    const hash = new Sha256();
    for (let start = 0; start < file.size; start += 1024 * 1024) {
      const block = await file.slice(start, start + 1024 * 1024).arrayBuffer();
      hash.update(new Uint8Array(block));
      if (start % (16 * 1024 * 1024) === 0)
        self.postMessage({ progress: (start + block.byteLength) / file.size });
    }
    self.postMessage({ digest: hash.finish() });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Cannot read this video.' });
  }
};
