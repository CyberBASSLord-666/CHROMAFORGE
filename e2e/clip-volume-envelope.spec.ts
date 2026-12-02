import { expect, test, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { dismissWavReceipt } from './wav-receipt';
import { pcmReaderAtRate } from '../src/timeline/dsp';

test.use({ hasTouch: true });

const rate = 44100,
  frames = 2 * rate;
const original = (i: number, ch: number) =>
  Math.round(
    (ch === 0 ? 4500 : 6500) * Math.sin((2 * Math.PI * (ch === 0 ? 220 : 330) * i) / rate),
  );
const level = (i: number) => (i < rate / 2 ? 1 : i < 1.5 * rate ? 0.5 + (i / rate - 0.5) : 1.5);
function note() {
  const wave = Buffer.alloc(44 + frames * 4);
  wave.write('RIFF');
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(2, 22);
  wave.writeUInt32LE(rate, 24);
  wave.writeUInt32LE(rate * 4, 28);
  wave.writeUInt16LE(4, 32);
  wave.writeUInt16LE(16, 34);
  wave.write('data', 36);
  wave.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++)
    for (let ch = 0; ch < 2; ch++) wave.writeInt16LE(original(i, ch), 44 + 4 * i + ch * 2);
  return wave;
}
async function mix(page: Page, stem = false) {
  await page.getByLabel('Timeline export format').selectOption(stem ? 'track' : 'mix');
  if (!stem) await page.getByLabel('Timeline mix WAV precision').selectOption('float32');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export timeline WAV', exact: true }).click(),
  ]);
  const bytes = await readFile((await download.path())!);
  await dismissWavReceipt(page, download.suggestedFilename());
  return bytes;
}
const timeline = (page: Page) =>
  page
    .getByRole('navigation', { name: 'Workspace views' })
    .getByRole('button', { name: 'Timeline', exact: true });

type LiveProbeCapture = { sampleRate: number; probes: number[][] };
// Convert only the known dry PCM. Envelope and pan expectations below remain
// independent, and the offline 44.1 kHz golden comparisons remain unchanged.
function drySourceAtRate(sampleRate: number) {
  return pcmReaderAtRate({
    id: 'clip-envelope-fixture', name: 'Two voices.wav', bytes: 44 + frames * 4,
    sampleRate: rate, channels: 2, frames, duration: frames / rate,
  }, sampleRate, {
    readFrames: async (start, count) => [0, 1].map(ch => Float32Array.from({ length: count }, (_, i) =>
      start + i >= 0 && start + i < frames ? original(start + i, ch) / 32768 : 0)),
  });
}

async function liveSamples(page: Page, probeFrames: number[]) {
  await page.evaluate(({ probeFrames, sourceRate }) => {
    const capture: LiveProbeCapture = { sampleRate: 0, probes: [] };
    let context: BaseAudioContext | undefined;
    let frame = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const result = start.apply(this, args);
      const buffer = this.buffer;
      if (buffer?.numberOfChannels === 2 && !this.loop &&
        !(this.context instanceof OfflineAudioContext) && buffer.sampleRate === this.context.sampleRate &&
        (!context || this.context === context)) {
        context = this.context;
        capture.sampleRate = context.sampleRate;
        for (const sourceFrame of probeFrames) {
          // Retain the authored probe times, including just after the 0.5 s step.
          const i = Math.round(sourceFrame * capture.sampleRate / sourceRate);
          if (i >= frame && i < frame + buffer.length) {
            capture.probes.push([
              i,
              buffer.getChannelData(0)[i - frame],
              buffer.getChannelData(1)[i - frame],
            ]);
          }
        }
        frame += buffer.length;
      }
      return result;
    };
    const hook = AudioBufferSourceNode.prototype.start;
    Object.assign(window, { clipProbes: capture, restoreClipProbes: () => {
      if (AudioBufferSourceNode.prototype.start === hook) AudioBufferSourceNode.prototype.start = start;
    } });
  }, { probeFrames, sourceRate: rate });
  const live = () =>
    page.evaluate(() => (window as unknown as { clipProbes: LiveProbeCapture }).clipProbes);
  try {
    await page.getByRole('button', { name: 'Play timeline', exact: true }).click();
    await expect.poll(async () => (await live()).probes.length).toBe(probeFrames.length);
    return await live();
  } finally {
    await page.evaluate(() => {
      const state = window as Window & { restoreClipProbes?: () => void };
      state.restoreClipProbes?.();
      delete state.restoreClipProbes;
    });
  }
}

test('clip volume point edits reach the live stereo buffers, master, stem and portable project', async ({
  page,
  browser,
  baseURL,
}, info) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('./?workspace=legacy');
  await timeline(page).click();
  await page.getByText('Session & track settings', { exact: true }).click();
  await page.getByLabel('Session length in beats').fill('4');
  await page.getByRole('button', { name: 'Set length', exact: true }).click();
  const rec = page.getByRole('region', { name: 'Timeline take recorder' });
  await rec
    .getByLabel('Import timeline audio file')
    .setInputFiles({ name: 'Two voices.wav', mimeType: 'audio/wav', buffer: note() });
  await expect(rec.getByRole('status')).toContainText('added at beat');
  const panel = page.locator('details.tl-clip-volume');
  await panel.locator('summary').click();
  // Native touch tap creates/selects a handle; one desktop drag creates one undo edit.
  const plot = panel.locator('svg.tl-volume-plot');
  await plot.scrollIntoViewIfNeeded();
  const rect = (await plot.boundingBox())!;
  const xy = (x: number, y: number) => ({
    x: Math.round(rect.x + rect.width * x),
    y: Math.round(rect.y + rect.height * y),
  });
  const p1 = xy(0.3, 0.65),
    p2 = xy(0.65, 0.3);
  await page.touchscreen.tap(p1.x, p1.y);
  await expect(panel.locator('summary')).toContainText('1 point');
  const beforeDrag = await panel.getByLabel('Clip volume (%)').inputValue();
  await page.touchscreen.tap(p1.x, p1.y);
  await expect(panel.locator('summary')).toContainText('1 point');
  await page.mouse.move(p1.x, p1.y);
  await page.mouse.down();
  await page.mouse.move(p2.x, p2.y, { steps: 8 });
  await page.mouse.up();
  await expect(panel.getByLabel('Clip volume (%)')).not.toHaveValue(beforeDrag);
  await expect(panel.locator('summary')).toContainText('1 point');
  await page.getByRole('button', { name: 'Undo timeline edit' }).click();
  await panel.getByLabel('Volume point', { exact: true }).selectOption({ index: 1 });
  await expect(panel.getByLabel('Clip volume (%)')).toHaveValue(beforeDrag);
  // Cancel an in-flight pointer edit before releasing the mouse.
  await plot.scrollIntoViewIfNeeded();
  const box = (await plot.boundingBox())!;
  const handle = {
    x: Math.round(box.x + box.width * 0.3),
    y: Math.round(box.y + box.height * 0.65),
  };
  await plot.evaluate((svg) =>
    svg.addEventListener(
      'pointerdown',
      (e) => {
        svg.setAttribute('data-test-pointer', String((e as PointerEvent).pointerId));
      },
      { once: true },
    ),
  );
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x + 20, handle.y - 10, { steps: 4 });
  await plot.dispatchEvent('pointercancel', {
    pointerId: Number(await plot.getAttribute('data-test-pointer')),
  });
  await page.mouse.up();
  await expect(panel.getByLabel('Clip volume (%)')).toHaveValue(beforeDrag);
  await panel.getByRole('button', { name: 'Reset clip volume' }).click();
  await expect(panel.locator('summary')).toContainText('0 points');
  const points = [
    { second: 0, gain: 1, curve: 'hold' },
    { second: 0.5, gain: 0.5, curve: 'linear' },
    { second: 1.5, gain: 1.5, curve: 'hold' },
  ];
  for (const [index, p] of points.entries()) {
    if (index) await panel.getByRole('button', { name: 'New volume point' }).click();
    await panel.getByLabel('Volume source seconds').fill(String(p.second));
    await panel.getByLabel('Clip volume (%)').fill(String(100 * p.gain));
    await panel.getByLabel('Curve to next point').selectOption(p.curve);
    await panel.getByRole('button', { name: 'Add volume point' }).press('Enter');
    await expect(panel.getByLabel('Volume point', { exact: true })).toHaveValue(String(p.second));
  }
  await panel.getByRole('button', { name: 'Reset clip volume' }).click();
  await expect(panel.locator('summary')).toContainText('0 points');
  await page.getByRole('button', { name: 'Undo timeline edit' }).click();
  await expect(panel.locator('summary')).toContainText('3 points');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // Read the actual live AudioBufferSource buffers at independent frame positions.
  const probeFrames = [10003, 22051, 31519, 44387, 77111];
  const probeReadback = await liveSamples(page, probeFrames);
  const dry = drySourceAtRate(probeReadback.sampleRate);
  const liveVerification = await Promise.all(probeReadback.probes.map(async ([i, l, r]) => {
    const [left, right] = await dry.readFrames(i, 1);
    const gain = level(i / probeReadback.sampleRate * rate);
    return { outputFrame: i, second: i / probeReadback.sampleRate,
      observed: [l, r], expected: [left[0] * gain, right[0] * gain] };
  }));
  await writeFile(info.outputPath('clip-volume-live-probes.json'), JSON.stringify({
    sourceRate: rate, sampleRate: probeReadback.sampleRate, requestedSourceFrames: probeFrames,
    probes: liveVerification,
  }, null, 2));
  for (const probe of liveVerification) {
    expect(probe.observed[0]).toBeCloseTo(probe.expected[0], 6);
    expect(probe.observed[1]).toBeCloseTo(probe.expected[1], 6);
  }
  const master = await mix(page);
  expect(master.readUInt16LE(20)).toBe(3);
  expect(master.readUInt16LE(22)).toBe(2);
  expect(master.readUInt32LE(24)).toBe(rate);
  expect(master.length).toBe(58 + 8 * frames);
  let maxError = 0;
  for (let i = 400; i < frames - 400; i++)
    for (let ch = 0; ch < 2; ch++)
      maxError = Math.max(
        maxError,
        Math.abs(master.readFloatLE(58 + i * 8 + ch * 4) - (original(i, ch) / 32768) * level(i)),
      );
  expect(maxError).toBeLessThan(1e-7);
  expect((await mix(page, true)).equals(master)).toBe(true);
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [portable] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export project bundle' }).click(),
  ]);
  const bundle = await readFile((await portable.path())!);
  const project = JSON.parse(Buffer.from(unzipSync(bundle)['project.json']).toString());
  expect(project.version).toBe(13);
  expect(project.timeline.tracks[0].sections[0].volumeEnvelope).toEqual(points);
  const fresh = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    const p = await fresh.newPage();
    await p.goto('./?workspace=legacy');
    await p.getByRole('button', { name: 'Project', exact: true }).click();
    await p.getByLabel('Import portable project bundle').setInputFiles({
      name: 'Volume.chromaforge',
      mimeType: 'application/octet-stream',
      buffer: bundle,
    });
    await expect(p.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
    await timeline(p).click();
    expect((await mix(p)).equals(master)).toBe(true);
  } finally {
    await fresh.close();
  }
  await writeFile(info.outputPath('clip-volume-stereo.wav'), master);
  await writeFile(info.outputPath('clip-volume-project.chromaforge'), bundle);
  await writeFile(
    info.outputPath('clip-volume-verification.json'),
    JSON.stringify(
      {
        rate,
        frames,
        channels: 2,
        points,
        maxAmplitudeError: maxError,
        samplesComparedPerChannel: frames - 800,
        liveSampleRate: probeReadback.sampleRate,
        liveProbes: probeReadback.probes,
        stemAndRestoredMasterEqual: true,
        masterSha256: createHash('sha256').update(master).digest('hex'),
      },
      null,
      2,
    ),
  );
});

test('pan envelopes move real stereo playback, rendered mix and stem and reopen from a portable project', async ({
  page,
  browser,
  baseURL,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./?workspace=legacy');
  await timeline(page).click();
  await page.getByText('Session & track settings', { exact: true }).click();
  await page.getByLabel('Session length in beats').fill('4');
  await page.getByRole('button', { name: 'Set length', exact: true }).click();
  const rec = page.getByRole('region', { name: 'Timeline take recorder' });
  await rec.getByLabel('Import timeline audio file').setInputFiles({
    name: 'Pan source.wav',
    mimeType: 'audio/wav',
    buffer: note(),
  });
  await expect(rec.getByRole('status')).toContainText('added at beat');
  const control = page.locator('details.tl-clip-pan');
  await control.locator('summary').click();
  const panPoints = [
    { second: 0, pan: -1, curve: 'hold' },
    { second: 0.5, pan: -1, curve: 'linear' },
    { second: 1.5, pan: 1, curve: 'hold' },
  ];
  for (const [i, point] of panPoints.entries()) {
    if (i) await control.getByRole('button', { name: 'New pan point', exact: true }).click();
    await control.getByLabel('Pan source seconds').fill(String(point.second));
    await control.getByLabel('Clip pan (%)').fill(String(point.pan * 100));
    await control.getByLabel('Pan curve to next point').selectOption(point.curve);
    await control.getByRole('button', { name: 'Add pan point' }).press('Enter');
    await expect(control.locator('summary')).toContainText(i + 1 + (i ? ' points' : ' point'));
  }
  await control.getByRole('button', { name: 'Reset clip pan' }).click();
  await expect(control.locator('summary')).toContainText('0 points');
  await page.getByRole('button', { name: 'Undo timeline edit' }).click();
  await expect(control.locator('summary')).toContainText('3 points');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const panned = (second: number, left: number, right: number) => {
    const pan = Math.min(1, Math.max(-1, (second - 1) * 2));
    const angle = ((pan < 0 ? pan + 1 : pan) * Math.PI) / 2;
    return pan < 0
      ? [left + right * Math.cos(angle), right * Math.sin(angle)]
      : [left * Math.cos(angle), right + left * Math.sin(angle)];
  };
  const expected = (i: number) => panned(i / rate, original(i, 0) / 32768, original(i, 1) / 32768);
  const probeFrames = [10003, 22051, 31519, 44387, 77111];
  const capture = await liveSamples(page, probeFrames);
  const probes = capture.probes, dry = drySourceAtRate(capture.sampleRate);
  const liveVerification = await Promise.all(probes.map(async ([i, left, right]) => {
    const source = await dry.readFrames(i, 1);
    return { outputFrame: i, second: i / capture.sampleRate, observed: [left, right],
      expected: panned(i / capture.sampleRate, source[0][0], source[1][0]) };
  }));
  await writeFile(info.outputPath('clip-pan-live-probes.json'), JSON.stringify({
    sourceRate: rate, sampleRate: capture.sampleRate, requestedSourceFrames: probeFrames,
    probes: liveVerification,
  }, null, 2));
  for (const probe of liveVerification) {
    expect(probe.observed[0]).toBeCloseTo(probe.expected[0], 6);
    expect(probe.observed[1]).toBeCloseTo(probe.expected[1], 6);
  }
  const master = await mix(page);
  expect(master.readUInt16LE(20)).toBe(3);
  expect(master.readUInt16LE(22)).toBe(2);
  expect(master.readUInt32LE(24)).toBe(rate);
  expect(master.length).toBe(58 + frames * 8);
  let maxError = 0;
  for (let i = 400; i < frames - 400; i++) {
    for (const [ch, sample] of expected(i).entries())
      maxError = Math.max(maxError, Math.abs(master.readFloatLE(58 + i * 8 + ch * 4) - sample));
  }
  expect(maxError).toBeLessThan(1e-7);
  expect((await mix(page, true)).equals(master)).toBe(true);
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export project bundle' }).click(),
  ]);
  const bundle = await readFile((await dl.path())!);
  const project = JSON.parse(Buffer.from(unzipSync(bundle)['project.json']).toString());
  expect(project.version).toBe(16);
  expect(project.timeline.tracks[0].sections[0].panEnvelope).toEqual(panPoints);
  const fresh = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    const p = await fresh.newPage();
    await p.goto('./?workspace=legacy');
    await p.getByRole('button', { name: 'Project', exact: true }).click();
    await p.getByLabel('Import portable project bundle').setInputFiles({
      name: 'Moving clip.chromaforge',
      mimeType: 'application/octet-stream',
      buffer: bundle,
    });
    await expect(p.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
    await timeline(p).click();
    expect((await mix(p)).equals(master)).toBe(true);
  } finally {
    await fresh.close();
  }
  await writeFile(info.outputPath('pan-envelope-stereo.wav'), master);
  await writeFile(info.outputPath('pan-envelope.chromaforge'), bundle);
  await writeFile(
    info.outputPath('pan-envelope.json'),
    JSON.stringify(
      {
        sampleRate: rate,
        frames,
        channels: 2,
        maxError,
        liveSampleRate: capture.sampleRate,
        probes,
        comparedFramesPerChannel: frames - 800,
        stemAndRestoredMasterEqual: true,
        sha256: createHash('sha256').update(master).digest('hex'),
      },
      null,
      2,
    ),
  );
});
