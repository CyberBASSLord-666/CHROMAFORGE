import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('real stereo Web Audio spectrum tracks a calibrated sweep and tuner measures A4 offsets, silence, and project restore', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const create = AudioContext.prototype.createAnalyser;
    let master: AnalyserNode | undefined, osc: OscillatorNode | undefined;
    AudioContext.prototype.createAnalyser = function () {
      const node = create.call(this);
      master ??= node;
      return node;
    };
    const helper = {
      tone(hz: number, end = hz, seconds = 0) {
        osc?.stop();
        const ctx = master!.context;
        const oscillator = ctx.createOscillator(),
          positive = ctx.createGain(),
          negative = ctx.createGain(),
          stereo = ctx.createChannelMerger(2);
        positive.gain.value = 0.1;
        negative.gain.value = -0.1;
        oscillator.connect(positive).connect(stereo, 0, 0);
        oscillator.connect(negative).connect(stereo, 0, 1);
        stereo.connect(master!);
        oscillator.frequency.setValueAtTime(hz, ctx.currentTime);
        if (seconds) oscillator.frequency.linearRampToValueAtTime(end, ctx.currentTime + seconds);
        oscillator.onended = () => {
          oscillator.disconnect();
          positive.disconnect();
          negative.disconnect();
          stereo.disconnect();
        };
        oscillator.start();
        osc = oscillator;
      },
      stop() {
        osc?.stop();
        osc = undefined;
      },
    };
    Object.assign(window, { analysisProbe: helper });
  });
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  const view = page.getByLabel('Field view');
  await view.selectOption('spectrum');
  const spectrum = page.getByLabel('Spectrum reading');
  await expect(spectrum).toHaveText('No signal');
  await page.evaluate(() => (window as any).analysisProbe.tone(220));
  await expect(spectrum).toContainText('Peak ');
  const parse = async () => {
    const [hz, db] = (await spectrum.innerText()).match(/[-\d.]+/g)!.map(Number);
    return { hz, db };
  };
  await expect.poll(async () => Math.abs((await parse()).hz - 220)).toBeLessThan(1);
  await expect.poll(async () => Math.abs((await parse()).db + 20)).toBeLessThan(0.75);
  await page.evaluate(() => (window as any).analysisProbe.tone(220, 880, 1.4));
  await expect
    .poll(async () => (await parse()).hz, { intervals: [40, 70, 80] })
    .toBeGreaterThan(350);
  expect((await parse()).hz).toBeLessThan(800);
  await expect.poll(async () => Math.abs((await parse()).hz - 880)).toBeLessThan(1);
  await view.selectOption('tuner');
  const tuner = page.getByLabel('Tuner reading');
  await expect(tuner).toContainText('A5');
  await page.evaluate(() => (window as any).analysisProbe.tone(432));
  const ref = page.getByLabel('A4 reference (Hz)');
  await expect(tuner).toHaveText(/A4 · 43[12]\.[0-9] Hz · −3[12] cents/);
  await ref.fill('432');
  await ref.press('Enter');
  await expect(tuner).toHaveText(/A4 · 43[12]\.[0-9] Hz · 0 cents/);
  await page.evaluate(() => (window as any).analysisProbe.stop());
  await expect(tuner).toHaveText('Waiting for a steady note');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' }),
    download = page.waitForEvent('download');
  await desk.getByRole('button', { name: 'Export JSON' }).click();
  const bytes = await readFile((await (await download).path())!),
    data = JSON.parse(bytes.toString());
  expect(data.version).toBe(7);
  expect(data.patch.visual.pitchReference).toBe(432);
  expect(data.patch.visual.stageView).toBe('tuner');
  await page.reload();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await desk
    .getByLabel('Import project JSON')
    .setInputFiles({ name: 'Calibrated tuner.json', mimeType: 'application/json', buffer: bytes });
  await expect(desk).toHaveCount(0);
  await expect(ref).toHaveValue('432');
  await expect(view).toHaveValue('tuner');
});

test('Studio sample playback reaches the post-master tuner without a synth or MIDI note', async ({
  page,
}) => {
  const rate = 22050,
    n = rate * 3,
    wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++)
    wav.writeInt16LE(Math.round(5000 * Math.sin((2 * Math.PI * 329.62756 * i) / rate)), 44 + i * 2);
  await page.goto('/?workspace=legacy');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Studio').click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await studio.getByLabel('New track type').selectOption('sample');
  await button('Add track').click();
  await studio
    .locator('.studio-sample input[type=file]')
    .setInputFiles({ name: 'Steady E4.wav', mimeType: 'audio/wav', buffer: wav });
  await expect(studio.getByText('Steady E4.wav', { exact: true }).first()).toBeVisible();
  await button('Add to arrangement').click();
  await button('Open Studio stage').click();
  await page.getByLabel('Field view').selectOption('tuner');
  await button('Play Studio arrangement').click();
  await expect(page.getByLabel('Tuner reading')).toHaveText(/E4 · 329\.[0-9] Hz · [−+]?0 cents/);
  await button('Stop Studio playback').click();
  await expect(page.getByLabel('Tuner reading')).toHaveText('Waiting for a steady note');
});

test('an offscreen field retires the stereo FFT tap and resumes it on return', async ({ page }) => {
  await page.addInitScript(() => {
    const read = AnalyserNode.prototype.getFloatFrequencyData;
    const disconnect = ChannelSplitterNode.prototype.disconnect;
    const activity = { reads: 0, disposals: 0 };
    Object.assign(window, { analysisActivity: activity });
    AnalyserNode.prototype.getFloatFrequencyData = function (array) {
      activity.reads++;
      return read.call(this, array);
    };
    ChannelSplitterNode.prototype.disconnect = function (...args: unknown[]) {
      activity.disposals++;
      return Reflect.apply(disconnect, this, args);
    };
  });
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByLabel('Field view').selectOption('spectrum');
  const field = page.locator('section.cf-field');
  const counts = () =>
    page.evaluate(() => (window as any).analysisActivity as { reads: number; disposals: number });
  await expect.poll(async () => (await counts()).reads).toBeGreaterThan(4);
  await field.evaluate((el) => {
    el.style.display = 'none';
  });
  await expect.poll(async () => (await counts()).disposals).toBeGreaterThan(0);
  const stopped = (await counts()).reads;
  // More than four spectrum update periods.
  await page.waitForTimeout(320);
  expect((await counts()).reads).toBe(stopped);
  await field.evaluate((el) => {
    el.style.removeProperty('display');
  });
  await field.scrollIntoViewIfNeeded();
  await expect.poll(async () => (await counts()).reads).toBeGreaterThan(stopped);
});
