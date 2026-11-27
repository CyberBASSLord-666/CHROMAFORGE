import type { Page, Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { dismissWavReceipt } from './wav-receipt';

export async function recording(page: Page, button: Locator) {
  const [d] = await Promise.all([page.waitForEvent('download'), button.click()]);
  await dismissWavReceipt(page, d.suggestedFilename());
  const b = await readFile((await d.path())!);
  const floating = b.readUInt16LE(20) === 3,
    start = floating ? 58 : 44,
    step = floating ? 8 : 4,
    rate = b.readUInt32LE(24);
  const samples = Float32Array.from({ length: Math.floor((b.length - start) / step) }, (_, i) =>
    floating ? b.readFloatLE(start + i * step) : b.readInt16LE(start + i * step) / 32768,
  );
  function amplitude(hz: number, from = 0, to = samples.length / rate) {
    let max = 0;
    const n = Math.floor(0.075 * rate);
    for (
      let pos = Math.floor(from * rate);
      pos + n < Math.min(samples.length, to * rate);
      pos += Math.floor(n / 2)
    ) {
      let a = 0,
        b = 0;
      for (let i = 0; i < n; i++) {
        const v = samples[pos + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)),
          angle = (2 * Math.PI * i * hz) / rate;
        a += v * Math.cos(angle);
        b += v * Math.sin(angle);
      }
      max = Math.max(max, (4 * Math.hypot(a, b)) / n);
    }
    return max;
  }
  return amplitude;
}
