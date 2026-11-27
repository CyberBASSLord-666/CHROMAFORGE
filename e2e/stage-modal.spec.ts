import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { installSimulatedInput } from './sim-midi-input';

declare global {
  interface Window {
    fieldPaints: number;
  }
}

const frames = (page: Page) => page.evaluate(() => window.fieldPaints);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function paused(page: Page) {
  const before = await frames(page);
  // A visible idle field ordinarily paints multiple frames within this interval.
  await page.waitForTimeout(400);
  expect(await frames(page)).toBe(before);
}
async function resumed(page: Page) {
  const before = await frames(page);
  await expect.poll(() => frames(page)).toBeGreaterThan(before + 2);
}

test('visible field freezes through nested dialogs while MIDI, WAV recording and level analysis stay active', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await installSimulatedInput(page);
  await page.addInitScript(() => {
    window.fieldPaints = 0;
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.closest('.cf-field-surface')) window.fieldPaints++;
      return clear.apply(this, args);
    };
  });
  await page.goto('/');
  await button(page, 'Start audio').click();
  await button(page, 'Connect MIDI').click();
  const midi = page.getByRole('dialog', { name: 'MIDI connections' });
  await expect(midi.getByLabel('Input device')).toHaveValue('test:keyboard');
  await midi.getByRole('button', { name: 'Close dialog' }).click();
  await resumed(page);
  await button(page, 'Record WAV').click();
  await button(page, 'Project').click();
  const project = page.getByRole('dialog', { name: 'Project desk' });
  await expect(project).toBeVisible();
  expect(
    await page.locator('.cf-field-surface').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
    }),
  ).toBe(true);
  await paused(page);
  await project.getByRole('button', { name: 'Recordings', exact: true }).click();
  const shelf = page.getByRole('dialog', { name: 'Recordings', exact: true });
  await expect(shelf).toBeVisible();
  const beforeChord = await frames(page);
  // Feed the browser MIDI input only while the stage is frozen. Leave Web Audio unmocked.
  await page.evaluate(() => {
    for (const note of [60, 64, 67]) window.chromaforgeTestMidi.message([0x90, note, 105]);
  });
  await page.waitForTimeout(450);
  await page.evaluate(() => {
    for (const note of [60, 64, 67]) window.chromaforgeTestMidi.message([0x80, note, 0]);
  });
  expect(await frames(page)).toBe(beforeChord);
  await shelf.getByRole('button', { name: 'Close dialog' }).click();
  await expect(project).toBeVisible();
  await paused(page);
  await project.getByRole('button', { name: 'Close dialog' }).click();
  await resumed(page);
  const [wav] = await Promise.all([
    page.waitForEvent('download'),
    button(page, 'Finish WAV').click(),
  ]);
  const bytes = await readFile((await wav.path())!);
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
  let energy = 0;
  for (let i = 44; i < bytes.length; i += 2) energy += bytes.readInt16LE(i) ** 2;
  expect(Math.sqrt(energy / ((bytes.length - 44) / 2))).toBeGreaterThan(100);
  const receipt = page.getByRole('dialog', { name: 'Your WAV recording' });
  const beforeAnalysis = await frames(page);
  await receipt.getByRole('button', { name: 'Analyze recording levels' }).click();
  await expect(receipt.getByLabel('Measured file levels')).toContainText('LUFS', {
    timeout: 15000,
  });
  expect(await frames(page)).toBe(beforeAnalysis);
  await receipt.getByRole('button', { name: 'Close dialog' }).click();
  await resumed(page);
  await button(page, 'Open field settings').click();
  await paused(page);
  await button(page, 'Close field settings').click();
  await resumed(page);
  await button(page, 'Learn').click();
  await paused(page);
  await button(page, 'Close lessons').click();
  await resumed(page);
});
