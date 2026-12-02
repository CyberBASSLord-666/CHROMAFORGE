import { test, expect, type Page, type Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import type { TimelineState } from '../src/timeline/model';
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
const recorder = (page: Page) => page.getByRole('region', { name: 'Timeline take recorder' });
async function installDevice(page: Page, count: number, settings = count, disableDirect = false) {
  await page.addInitScript(
    ({ count, settings, disableDirect }) => {
      if (disableDirect)
        Object.defineProperty(window, 'MediaStreamTrackProcessor', {
          value: undefined,
          configurable: true,
        });
      const tracks: MediaStreamTrack[] = [];
      const contexts: AudioContext[] = [];
      // WebKit may collect an unreferenced WebIDL wrapper between mounting the
      // fixture and pressing Enable input, dropping overrides on that wrapper.
      const devices = navigator.mediaDevices;
      Object.assign(window, { __recordingFixture: { tracks, contexts, devices } });
      Object.defineProperty(devices, 'getUserMedia', {
        configurable: true,
        value: async (request: MediaStreamConstraints) => {
          Object.assign(window, { __inputRequest: request });
          const ctx = new AudioContext({ sampleRate: 44100 });
          contexts.push(ctx);
          await ctx.resume();
          const out = new MediaStreamAudioDestinationNode(ctx, {
            channelCount: count,
            channelCountMode: 'explicit',
            channelInterpretation: 'discrete',
          });
          const loop = ctx.createBuffer(count, ctx.sampleRate, ctx.sampleRate);
          for (let ch = 0; ch < count; ch++) {
            const data = loop.getChannelData(ch);
            for (let i = 0; i < data.length; i++)
              data[i] =
                0.15 * Math.sin((2 * Math.PI * (220 * (ch + 1)) * i) / ctx.sampleRate) +
                (i % 11025 < 12 ? 0.72 : 0);
          }
          const source = ctx.createBufferSource();
          source.buffer = loop;
          source.loop = true;
          source.connect(out);
          source.start();
          const track = out.stream.getAudioTracks()[0];
          const original = track.getSettings.bind(track);
          Object.defineProperty(track, 'getSettings', {
            value: () => ({ ...original(), channelCount: settings }),
          });
          const stop = track.stop.bind(track);
          track.stop = () => {
            stop();
            source.stop();
            void ctx.close();
          };
          tracks.push(track);
          return out.stream;
        },
      });
    },
    { count, settings, disableDirect },
  );
}
async function requireDiscreteInput(rec: Locator, browserName: string, count: number) {
  if (browserName !== 'webkit') return;
  await expect(rec).toContainText(
    new RegExp(count + ' input channels delivered|Separate device lanes are unavailable'),
  );
  if (await rec.getByText(/Separate device lanes are unavailable/).isVisible()) {
    await expect(rec.getByRole('combobox', { name: 'Recording layout' })).toHaveCount(0);
    test.skip(
      true,
      'This WebKit capture route delivered a stereo downmix; discrete ' +
        count +
        '-channel capture needs a preserving input route.',
    );
  }
}
async function countReceipts(page: Page) {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const q = indexedDB.open('chromaforge-timeline');
        q.onerror = () => reject(q.error);
        q.onsuccess = () => {
          const db = q.result;
          const read = db.transaction('drafts').objectStore('drafts').getAll();
          read.onsuccess = () => {
            const count = read.result.filter((r) => r.kind === 'group' && r.receipt?.length).length;
            db.close();
            resolve(count);
          };
          read.onerror = () => {
            db.close();
            reject(read.error);
          };
        };
      }),
  );
}
async function projectFile(page: Page) {
  await button(page, 'Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    button(desk, 'Export JSON').click(),
  ]);
  const json = await readFile((await file.path())!);
  await button(desk, 'Close dialog').click();
  const portable = JSON.parse(json.toString());
  const archive = unzipSync(Buffer.from(portable.archive, 'base64'));
  const manifest = JSON.parse(Buffer.from(archive['project.json']).toString());
  return { json, archive, timeline: manifest.timeline as TimelineState };
}
function inspectWav(bytes: Uint8Array) {
  const wave = Buffer.from(bytes);
  expect(wave.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wave.readUInt16LE(20)).toBe(1);
  expect(wave.readUInt16LE(34)).toBe(16);
  const channels = wave.readUInt16LE(22),
    rate = wave.readUInt32LE(24),
    frames = (wave.length - 44) / channels / 2;
  const pcm = Array.from({ length: channels }, (_, ch) =>
    Array.from(
      { length: frames },
      (_, i) => wave.readInt16LE(44 + 2 * (i * channels + ch)) / 32768,
    ),
  );
  return { pcm, rate, frames };
}
function amplitude(pcm: number[], rate: number, f: number) {
  let a = 0,
    b = 0;
  for (let i = 0; i < pcm.length; i++) {
    const phase = (2 * Math.PI * f * i) / rate;
    a += pcm[i] * Math.cos(phase);
    b += pcm[i] * Math.sin(phase);
  }
  return (Math.hypot(a, b) * 2) / pcm.length;
}
function edges(pcm: number[]) {
  return pcm.flatMap((sample, i) => (sample > 0.4 && (i === 0 || pcm[i - 1] <= 0.4) ? [i] : []));
}
test('a four-channel audio device records separate stereo pairs with distinct tones, identical sample markers, one undo and a portable project', async ({
  page,
  browser,
  browserName,
  baseURL,
}) => {
  await installDevice(page, 4);
  await page.goto('/?workspace=legacy');
  await button(page, 'Timeline').click();
  const rec = recorder(page);
  await button(rec, 'Enable input').click();
  await requireDiscreteInput(rec, browserName, 4);
  await expect(rec).toContainText('4 input channels delivered');
  await rec.getByRole('combobox', { name: 'Recording layout' }).selectOption('pairs');
  await button(rec, 'Record take').click();
  await expect(button(rec, 'Finish take')).toBeVisible();
  await page.waitForTimeout(825);
  await button(rec, 'Finish take').click();
  await expect(rec.getByRole('status')).toContainText('2 aligned input tracks added');
  expect(
    await page.evaluate(() =>
      (window as any).__recordingFixture.tracks.every(
        (t: MediaStreamTrack) => t.readyState === 'ended',
      ),
    ),
  ).toBe(true);
  expect(await page.evaluate(() => (window as any).__inputRequest.audio.channelCount.ideal)).toBe(
    8,
  );
  const picker = page.getByRole('combobox', { name: 'Timeline track', exact: true });
  await expect(picker.locator('option')).toHaveCount(2);
  await button(page, 'Undo timeline edit').click();
  await expect(picker.getByRole('option', { name: 'Inputs 3–4' })).toHaveCount(0);
  await button(page, 'Redo timeline edit').click();
  await expect(picker.locator('option')).toHaveCount(2);
  expect(await countReceipts(page)).toBe(1);
  await button(page, 'Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Four inputs');
  await button(desk, 'Save project').click();
  await expect.poll(() => countReceipts(page)).toBe(0);
  await button(desk, 'Close dialog').click();
  const { json, archive, timeline } = await projectFile(page);
  expect(timeline.tracks.map((t) => t.name)).toEqual(['Inputs 1–2', 'Inputs 3–4']);
  const waves = timeline.tracks.map((t) =>
    inspectWav(archive['audio/' + t.takes[0].assetId + '.wav']),
  );
  expect(waves[0].frames).toBe(waves[1].frames);
  expect(waves[0].frames).toBeGreaterThan(10000);
  expect(timeline.tracks[1].takes[0].startBeat).toBe(timeline.tracks[0].takes[0].startBeat);
  const reference = edges(waves[0].pcm[0]);
  expect(reference.length).toBeGreaterThan(0);
  for (const [i, w] of waves.entries()) {
    expect(w.pcm.length).toBe(2);
    for (const [j, samples] of w.pcm.entries()) {
      expect(edges(samples)).toEqual(reference);
      for (let k = 1; k <= 4; k++) {
        const magnitude = amplitude(samples, w.rate, 220 * k);
        if (k === i * 2 + j + 1) expect(magnitude).toBeGreaterThan(0.11);
        else expect(magnitude).toBeLessThan(0.025);
      }
    }
  }
  await page.close();
  const other = await browser.newContext({ baseURL });
  try {
    const p = await other.newPage();
    await p.goto('/?workspace=legacy');
    await button(p, 'Project').click();
    await p
      .getByLabel('Import project JSON')
      .setInputFiles({ name: 'four-inputs.json', buffer: json, mimeType: 'application/json' });
    await expect(p.getByRole('dialog', { name: 'Project desk' })).toHaveCount(0);
    await button(p, 'Timeline').click();
    const restored = await projectFile(p);
    expect(restored.timeline).toEqual(timeline);
    for (const a of timeline.assets)
      expect(restored.archive['audio/' + a.id + '.wav']).toEqual(archive['audio/' + a.id + '.wav']);
  } finally {
    await other.close();
  }
});
test('single-channel negotiation and a stereo downmix do not expose phantom hardware channels', async ({
  browser,
  baseURL,
}) => {
  for (const device of [
    { count: 1, settings: 1 },
    { count: 2, settings: 8 },
  ]) {
    const ctx = await browser.newContext({ baseURL });
    try {
      const p = await ctx.newPage();
      await installDevice(p, device.count, device.settings, true);
      await p.goto('/?workspace=legacy');
      await button(p, 'Timeline').click();
      const rec = recorder(p);
      await button(rec, 'Enable input').click();
      await expect(rec).toContainText(
        device.count === 1 ? 'one input channel' : 'Separate device lanes are unavailable',
      );
      await expect(rec.getByRole('combobox', { name: 'Recording layout' })).toHaveCount(0);
      if (device.count === 2) {
        await button(rec, 'Record take').click();
        await expect(button(rec, 'Finish take')).toBeVisible();
        await p.waitForTimeout(720);
        await button(rec, 'Finish take').click();
        await expect(rec.getByRole('status')).toContainText('added at beat');
        const { timeline, archive } = await projectFile(p);
        const mixed = inspectWav(archive['audio/' + timeline.assets[0].id + '.wav']);
        expect(mixed.pcm).toHaveLength(2);
        for (const [i, hz] of [220, 440].entries())
          expect(amplitude(mixed.pcm[i], mixed.rate, hz)).toBeGreaterThan(0.06);
      } else {
        await button(rec, 'Release input').click();
      }
      expect(await p.evaluate(() => (window as any).__recordingFixture.tracks[0].readyState)).toBe(
        'ended',
      );
    } finally {
      await ctx.close();
    }
  }
});
test('cancel captures no tracks, then select nonadjacent mono inputs and recover a retriable failed group write', async ({
  page,
  browserName,
}) => {
  await installDevice(page, 8);
  await page.addInitScript(() => {
    let fail = false;
    window.addEventListener('fail-input-write', () => {
      fail = true;
    });
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      if (fail && args[1] === 'readwrite' && Array.isArray(args[0]) && args[0].includes('parts')) {
        fail = false;
        throw new DOMException('Test disk full', 'QuotaExceededError');
      }
      return transaction.apply(this, args);
    };
  });
  await page.goto('/?workspace=legacy');
  await button(page, 'Timeline').click();
  await button(page, 'Add audio track').click();
  const rec = recorder(page);
  const arm = async () => {
    await button(rec, 'Enable input').click();
    await requireDiscreteInput(rec, browserName, 8);
    await rec.getByRole('combobox', { name: 'Recording layout' }).selectOption('mono');
    for (const ch of [2, 3, 4, 5, 6, 8])
      await rec.getByRole('checkbox', { name: 'Arm Input ' + ch, exact: true }).uncheck();
    const left = rec.getByLabel('Destination for Input 1', { exact: true });
    const right = rec.getByLabel('Destination for Input 7', { exact: true });
    await left.selectOption({ index: 1 });
    await right.selectOption({ index: 1 });
    await expect(button(rec, 'Record take')).toBeDisabled();
    await right.selectOption('');
  };
  await arm();
  await button(rec, 'Record take').click();
  page.once('dialog', (d) => d.accept());
  await button(rec, 'Discard recording').click();
  await expect(rec).toContainText('No takes were added');
  await button(rec, 'Recover interrupted takes').click();
  await expect(rec).toContainText('No interrupted takes found.');
  await arm();
  await button(rec, 'Record take').click();
  await page.evaluate(() => window.dispatchEvent(new Event('fail-input-write')));
  await expect(button(rec, 'Retry save')).toBeVisible({ timeout: 8000 });
  await button(rec, 'Retry save').click();
  await expect(rec).toContainText('2 aligned input tracks added');
  const project = await projectFile(page);
  expect(project.timeline.tracks.map((t) => t.name)).toEqual(['Audio 1', 'Input 7']);
  expect(project.timeline.assets[0].frames).toBe(project.timeline.assets[1].frames);
  const expected = [220, 1540];
  project.timeline.tracks.forEach((t, i) => {
    const wav = inspectWav(project.archive['audio/' + t.takes[0].assetId + '.wav']);
    expect(wav.pcm.length).toBe(1);
    expect(amplitude(wav.pcm[0], wav.rate, expected[i])).toBeGreaterThan(0.1);
  });
});

test('a page interruption preserves a complete group of disk-backed blocks for recovery on fresh tracks', async ({
  page,
}) => {
  await installDevice(page, 2);
  await page.goto('/?workspace=legacy');
  await button(page, 'Timeline').click();
  const rec = recorder(page);
  await button(rec, 'Enable input').click();
  await rec.getByRole('combobox', { name: 'Recording layout' }).selectOption('mono');
  await button(rec, 'Record take').click();
  await page.waitForFunction(() =>
    document.querySelector('.take-arm')?.textContent?.includes('Finish take'),
  );
  await page.waitForTimeout(980);
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    window.dispatchEvent(new PageTransitionEvent('pageshow'));
  });
  await expect(rec).toContainText('Interrupted take kept');
  await button(rec, 'Recover interrupted takes').click();
  await button(rec, 'Place aligned tracks at cursor').click();
  await expect(rec).toContainText('2 aligned takes recovered');
  const { timeline } = await projectFile(page);
  expect(timeline.assets).toHaveLength(2);
  expect(timeline.assets[0].frames).toBe(timeline.assets[1].frames);
  expect(timeline.assets[0].frames).toBeGreaterThanOrEqual(16384);
});
