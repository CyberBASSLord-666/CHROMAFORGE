import { test, expect, type Page, type Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { makeProject, FACTORY_PRESETS } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { emptyTimeline } from '../src/timeline/model';
import { encodeWav } from '../src/audio/wav';
import { dismissWavReceipt } from './wav-receipt';

async function wav(page: Page, button: Locator) {
  const [d] = await Promise.all([page.waitForEvent('download'), button.click()]);
  await dismissWavReceipt(page, d.suggestedFilename());
  return readFile((await d.path())!);
}
test('rendered loop repeats the linked stereo range at the output clock, seeks under conductor changes and stays out of live recording', async ({
  page,
}) => {
  const s = emptyStudio(),
    t = newTrack('drums', 'Cue', FACTORY_PRESETS[0]);
  t.clips[s.scenes[0].id] = {
    kind: 'drums',
    beats: 8,
    hits: [{ beat: 2, note: 36, velocity: 115 }],
  };
  s.tracks = [t];
  s.arrangement = [{ id: 'one', sceneId: s.scenes[0].id, repeats: 1 }];
  s.conductor = {
    tempo: [
      { beat: 0, bpm: 240 },
      { beat: 2, bpm: 120 },
    ],
    meter: [],
  };
  const project = makeProject(
    'Audition test',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    s,
    undefined,
    emptyTimeline(),
  );
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'probe');
    localStorage.setItem(
      'chromaforge.session.v1.probe',
      JSON.stringify({ time: Date.now(), project: p }),
    );
    const probe = ((window as any).loopProbe = {
      started: 0,
      ended: 0,
      samples: [] as number[],
      peaks: [] as number[],
      offset: 0,
      duration: 0,
      frames: 0,
    });
    const original = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0, duration?: number) {
      if (this.loop && this.buffer && this.context instanceof AudioContext) {
        const ctx = this.context,
          buffer = this.buffer,
          analyser = ctx.createAnalyser(),
          silent = ctx.createGain();
        silent.gain.value = 0;
        this.connect(analyser);
        analyser.connect(silent);
        silent.connect(ctx.destination);
        analyser.fftSize = 1024;
        probe.started++;
        probe.duration = buffer.duration;
        probe.frames = buffer.length;
        probe.offset = offset;
        probe.samples = Array.from(
          buffer
            .getChannelData(0)
            .filter((_, i) => i >= 80 && i < buffer.length - 80 && (i - 80) % 13 === 0),
        );
        const at = ctx.currentTime,
          data = new Float32Array(1024);
        const timer = setInterval(() => {
          analyser.getFloatTimeDomainData(data);
          const cycle = Math.floor((ctx.currentTime - at) / buffer.duration);
          if (cycle < 6)
            probe.peaks[cycle] = Math.max(probe.peaks[cycle] ?? 0, ...data.map(Math.abs));
        }, 15);
        this.addEventListener(
          'ended',
          () => {
            clearInterval(timer);
            analyser.disconnect();
            silent.disconnect();
            probe.ended++;
          },
          { once: true },
        );
      }
      if (duration === undefined) return original.call(this, when, offset);
      return original.call(this, when, offset, duration);
    };
  }, project);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  const rate = 16000,
    samples = new Int16Array(rate * 2);
  for (let i = 0; i < rate; i++) {
    const amp =
      i / rate > 0.34 && i / rate < 0.43 ? 0.28 * Math.sin((2 * Math.PI * 523 * i) / rate) : 0;
    samples[2 * i] = samples[2 * i + 1] = Math.round(amp * 32767);
  }
  const asset = encodeWav([samples.buffer], rate);
  await page
    .getByLabel('Import timeline audio file')
    .setInputFiles({
      name: 'Sync tone.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from(await asset.arrayBuffer()),
    });
  await expect(page.locator('.take-status')).toContainText('added at beat');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const exp = page.locator('.studio-exports');
  await exp.locator('summary').click();
  await exp.getByLabel('Render range').selectOption('selection');
  await exp.getByLabel('Render start beat').fill('1');
  await exp.getByLabel('Render end beat').fill('3');
  await exp.getByLabel('Effects tail').selectOption('0');
  const range = exp.getByRole('region', { name: 'Rendered loop audition' });
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await range.getByRole('button', { name: 'Loop selected mix' }).click();
  await expect(range.getByText('Looping the rendered stereo selection.')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as any).loopProbe.peaks[1] ?? 0))
    .toBeGreaterThan(0.04);
  const p = await page.evaluate(() => (window as any).loopProbe);
  expect(p.duration).toBeCloseTo(0.75, 5);
  // Both the linked audio pulse and Studio downbeat must be present in the same native buffer.
  for (const [from, to] of [
    [0.1, 0.17],
    [0.26, 0.32],
  ])
    expect(
      Math.max(
        ...p.samples
          .slice(Math.floor((from * 44100 - 80) / 13), Math.ceil((to * 44100 - 80) / 13))
          .map(Math.abs),
      ),
    ).toBeGreaterThan(0.025);
  await range.getByLabel('Audition seek beat').fill('2.5');
  await range.getByRole('button', { name: 'Seek audition' }).click();
  expect(await page.evaluate(() => (window as any).loopProbe.offset)).toBeCloseTo(0.5, 5);
  const live = await wav(page, page.getByRole('button', { name: 'Finish WAV', exact: true }));
  let peak = 0;
  for (let i = 44; i + 1 < live.length; i += 4)
    peak = Math.max(peak, Math.abs(live.readInt16LE(i)));
  expect(peak).toBeLessThan(10);
  await range.getByRole('button', { name: 'Stop loop audition' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).loopProbe.ended)).toBe(2);
  const mixed = await wav(page, exp.getByRole('button', { name: 'Render WAV', exact: true }));
  expect(mixed.readUInt32LE(40) / 4).toBe(p.frames);
  let worst = 0;
  for (let j = 0; j < p.samples.length; j++)
    worst = Math.max(
      worst,
      Math.abs(mixed.readInt16LE(44 + 4 * (80 + j * 13)) / 32768 - p.samples[j]),
    );
  expect(worst).toBeLessThan(0.001);
  await range.getByRole('button', { name: 'Loop selected mix' }).click();
  await expect(range.getByText('Looping the rendered stereo selection.')).toBeVisible();
  await exp.getByLabel('Render start beat').fill('1.25');
  await expect(range.getByRole('button', { name: 'Loop selected mix' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).loopProbe.ended)).toBe(3);
});

test('cancel an in-flight range audition and leave Studio export usable', async ({ page }) => {
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Load demo', exact: true }).click();
  const exp = page.locator('.studio-exports');
  await exp.locator('summary').click();
  await exp.getByLabel('Render range').selectOption('selection');
  await exp.getByLabel('Render end beat').fill('32');
  const region = exp.getByRole('region', { name: 'Rendered loop audition' });
  await region.getByRole('button', { name: 'Loop selected mix' }).click();
  await region.getByRole('button', { name: 'Cancel loop audition' }).click();
  await expect(region.getByText('Loop audition cancelled.')).toBeVisible();
  await exp.getByLabel('Render end beat').fill('1');
  await region.getByRole('button', { name: 'Loop selected mix' }).click();
  await expect(region.getByRole('button', { name: 'Stop loop audition' })).toBeVisible();
  await exp.locator('summary').click();
  await exp.locator('summary').click();
  await expect(region.getByRole('button', { name: 'Loop selected mix' })).toBeEnabled();
});
