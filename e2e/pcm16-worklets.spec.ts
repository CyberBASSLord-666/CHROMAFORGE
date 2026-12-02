import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { dismissWavReceipt } from './wav-receipt';

test('shipped realtime recorder and offline bounce modules preserve every PCM16 code on browser audio threads', async ({
  page,
}) => {
  test.setTimeout(75000);
  const scripts = new Set<string>();
  page.on('response', response => {
    if (response.request().resourceType() === 'script' && response.ok()) scripts.add(response.url());
  });
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Load demo', exact: true }).click();
  const exports = page.locator('.studio-exports');
  await exports.locator('summary').click();
  await exports.getByLabel('Effects tail').selectOption('0');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    exports.getByRole('button', { name: 'Render WAV', exact: true }).click(),
  ]);
  await dismissWavReceipt(page, file.suggestedFilename());
  // Worklets load outside the page's ordinary network event stream. Resolve
  // their hashed URLs from the JavaScript actually served with this build.
  const modules = { capture: '', bounce: '' };
  for (const url of scripts) {
    const response = await page.request.get(url);
    expect(response.ok()).toBe(true);
    const js = await response.text();
    const capture = js.match(/["'](capture-[\w-]+\.js)["']/)?.[1];
    const bounce = js.match(/["'](bounce-processor-[\w-]+\.js)["']/)?.[1];
    if (capture) modules.capture = new URL(capture, url).href;
    if (bounce) modules.bounce = new URL(bounce, url).href;
    if (modules.capture && modules.bounce) break;
  }
  expect(modules.capture).not.toEqual('');
  expect(modules.bounce).not.toEqual('');

  const result = await page.evaluate(async ({ capture, bounce }) => {
    const rate = 48000,
      count = 65536,
      guards = [1, -1, 1.25, -1.25, 0.5 / 32768, -0.5 / 32768, 1.5 / 32768, -1.5 / 32768, 0],
      frames = count + guards.length;
    function sourceFor(ctx: BaseAudioContext) {
      const buffer = ctx.createBuffer(2, frames, rate);
      for (let ch = 0; ch < 2; ch++) {
        const data = buffer.getChannelData(ch);
        for (let i = 0; i < frames; i++)
          data[i] =
            i < count
              ? (ch === 0 ? i - 32768 : 32767 - i) / 32768
              : guards[ch === 0 ? i - count : guards.length - 1 - (i - count)];
      }
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      return node;
    }
    const hash = async (bytes: Uint8Array<ArrayBuffer>) =>
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('');
    const live = new AudioContext({ sampleRate: rate, latencyHint: 'interactive' });
    let liveHash = '';
    try {
      await live.resume();
      await live.audioWorklet.addModule(capture);
      const node = new AudioWorkletNode(live, 'chromaforge-capture', {
        channelCount: 2,
        channelCountMode: 'explicit',
        outputChannelCount: [1],
      });
      const source = sourceFor(live),
        chunks: ArrayBuffer[] = [];
      const settled = new Promise<void>((done) => {
        node.port.onmessage = ({ data }) => {
          if (data.type === 'pcm') chunks.push(data.data);
          else if (data.type === 'end') done();
        };
      });
      const played = new Promise<void>((done) => {
        source.onended = () => done();
      });
      source.connect(node);
      node.connect(live.destination);
      node.port.postMessage({ type: 'start', id: 77, maxFrames: frames + rate * 6 });
      source.start(live.currentTime + 0.15);
      await played;
      await new Promise((resolve) => setTimeout(resolve, 75));
      node.port.postMessage({ type: 'stop', id: 77 });
      await settled;
      const raw = await new Blob(chunks).arrayBuffer(),
        pcm = new Int16Array(raw);
      let start = 0;
      while (start + 3 < pcm.length && (pcm[start] !== -32768 || pcm[start + 2] !== -32767))
        start += 2;
      if (start + 2 * frames > pcm.length)
        throw Error('Stereo source sweep missing from live recording.');
      liveHash = await hash(new Uint8Array(raw, start * 2, frames * 4));
      node.port.close();
      source.disconnect();
      node.disconnect();
    } finally {
      await live.close();
    }
    async function offline(floating: boolean) {
      const ctx = new OfflineAudioContext(1, frames, rate);
      await ctx.audioWorklet.addModule(bounce);
      const node = new AudioWorkletNode(ctx, 'chromaforge-offline-wav', {
        channelCount: 2,
        channelCountMode: 'explicit',
        outputChannelCount: [1],
        processorOptions: { frames, floating },
      });
      const chunks: ArrayBuffer[] = [];
      const settled = new Promise<void>((done) => {
        node.port.onmessage = ({ data }) => {
          if (data === 'done') done();
          else chunks.push(data);
        };
      });
      const source = sourceFor(ctx);
      source.connect(node);
      node.connect(ctx.destination);
      source.start(0);
      await Promise.all([ctx.startRendering(), settled]);
      node.port.close();
      source.disconnect();
      node.disconnect();
      return hash(new Uint8Array(await new Blob(chunks).arrayBuffer()));
    }
    return { live: liveHash, mix: await offline(false), stem: await offline(true) };
  }, modules);
  const guards = [1, -1, 1.25, -1.25, 0.5 / 32768, -0.5 / 32768, 1.5 / 32768, -1.5 / 32768, 0],
    codes = [32767, -32768, 32767, -32768, 1, 0, 2, -1, 0];
  const n = 65536 + codes.length;
  const pcm = Buffer.alloc(n * 4),
    floating = Buffer.alloc(n * 8);
  for (let i = 0; i < n; i++)
    for (let ch = 0; ch < 2; ch++) {
      const candidate = ch === 0 ? i - 32768 : 32767 - i,
        extra = ch === 0 ? i - 65536 : codes.length - 1 - (i - 65536);
      pcm.writeInt16LE(i < 65536 ? candidate : codes[extra], (2 * i + ch) * 2);
      floating.writeFloatLE(i < 65536 ? candidate / 32768 : guards[extra], (2 * i + ch) * 4);
    }
  const hash = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');
  expect(result).toEqual({ live: hash(pcm), mix: hash(pcm), stem: hash(floating) });
});
