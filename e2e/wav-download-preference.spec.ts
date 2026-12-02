import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const receipt = (page: Page) => page.getByRole('dialog', { name: 'Your WAV recording' });
const action = (area: Page | Locator, name: string) => area.getByRole('button', { name, exact: true });
const close = (dialog: Locator) => action(dialog, 'Close dialog').click();

async function project(page: Page) {
  await action(page, 'Project').click();
  return page.getByRole('dialog', { name: 'Project desk' });
}

async function choosePreview(page: Page) {
  await page.goto('./?workspace=legacy');
  const desk = await project(page);
  const mode = desk.getByLabel('When a WAV is ready');
  await expect(mode).toHaveValue('automatic');
  await mode.selectOption('preview');
  await expect(mode).toHaveAccessibleDescription(/choose Download WAV/);
  await close(desk);
}

async function fileBytes(page: Page, control: Locator) {
  const [file] = await Promise.all([page.waitForEvent('download'), control.click()]);
  expect(await file.failure()).toBeNull();
  const data = await readFile((await file.path())!);
  await page.bringToFront();
  return data;
}

async function savedPreview(page: Page) {
  const dialog = receipt(page);
  await expect(dialog.getByText(/You can reopen this recording from Project/)).toBeVisible();
  await expect(dialog.getByLabel('WAV recording preview')).toBeVisible();
  return dialog.getByRole('link', { name: 'Download WAV', exact: true });
}

function expectAudiblePcm16(wav: Buffer, source: string) {
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
  expect([wav.readUInt16LE(20), wav.readUInt16LE(22), wav.readUInt16LE(34)]).toEqual([1, 2, 16]);
  expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
  let peak = 0;
  for (let at = 44; at + 1 < wav.length; at += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(at)));
  expect(peak).toBeGreaterThan(100);
  test.info().annotations.push({
    type: 'Decoded WAV',
    description: JSON.stringify({
      source, frames: (wav.length - 44) / 4, sampleRate: wav.readUInt32LE(24),
      channels: 2, bits: 16, peak: peak / 32768, sha256: createHash('sha256').update(wav).digest('hex'),
    }),
  });
}

test('a preview-first live take can be heard, explicitly downloaded and reopened after reload', async ({ page }) => {
  const downloads: string[] = [];
  page.on('download', file => downloads.push(file.suggestedFilename()));
  await choosePreview(page);
  await page.reload();
  const desk = await project(page);
  const mode = desk.getByLabel('When a WAV is ready');
  await expect(mode).toHaveValue('preview');
  const otherTab = await page.context().newPage();
  await otherTab.goto(page.url());
  const otherMode = (await project(otherTab)).getByLabel('When a WAV is ready');
  await expect(otherMode).toHaveValue('preview');
  await otherMode.selectOption('automatic');
  await expect(mode).toHaveValue('automatic');
  await otherMode.selectOption('preview');
  await expect(mode).toHaveValue('preview');
  await otherTab.close();
  await page.bringToFront();
  await close(desk);
  await action(page, 'Record WAV').click();
  const key = page.locator('#performance-keys [data-pitch]').first();
  await key.focus();
  await page.keyboard.down('Enter');
  await expect(page.getByTestId('synth-voice-count')).toHaveText('1 voice');
  await page.waitForTimeout(250);
  await page.keyboard.up('Enter');
  await action(page, 'Finish WAV').click();
  const link = await savedPreview(page);
  await receipt(page).getByLabel('WAV recording preview').evaluate(async (audio: HTMLAudioElement) => {
    await audio.play();
    audio.pause();
  });
  expect(downloads).toHaveLength(0);
  const take = await fileBytes(page, link);
  expectAudiblePcm16(take, 'Live take');
  expect(downloads).toHaveLength(1);

  await page.reload();
  const reopened = await project(page);
  await expect(reopened.getByLabel('When a WAV is ready')).toHaveValue('preview');
  await action(reopened, 'Last WAV').click();
  const restored = await savedPreview(page);
  expect(downloads).toHaveLength(1);
  expect((await fileBytes(page, restored)).equals(take)).toBe(true);
  await close(receipt(page));
  if (!(await reopened.isVisible())) await action(page, 'Project').click();
  await action(reopened, 'Recordings').click();
  const shelf = page.getByRole('dialog', { name: 'Recordings' });
  await expect(shelf.getByRole('listitem')).toHaveCount(1);
  await shelf.getByRole('button', { name: /^Open .*\.wav$/ }).click();
  const archived = receipt(page).getByRole('link', { name: 'Download WAV' });
  expect((await fileBytes(page, archived)).equals(take)).toBe(true);
  expect(downloads).toHaveLength(3);
});

test('Studio and Timeline renders preview first while Download original WAV remains explicit', async ({ page }) => {
  test.setTimeout(90_000);
  const downloads: string[] = [];
  page.on('download', file => downloads.push(file.suggestedFilename()));
  await choosePreview(page);
  await action(page, 'Studio').click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await action(studio, 'Load demo').click();
  await expect(action(studio, 'Launch Pulse')).toBeVisible();
  await action(studio, 'Arrange').click();
  const exports = page.locator('.studio-exports');
  await exports.locator('summary').click();
  await exports.getByLabel('Effects tail').selectOption('0');
  await action(exports, 'Render WAV').click();
  const studioFile = await savedPreview(page);
  expect(downloads).toHaveLength(0);
  const mix = await fileBytes(page, studioFile);
  expectAudiblePcm16(mix, 'Studio master');
  await close(receipt(page));

  await action(page, 'Timeline').click();
  const takes = page.getByRole('region', { name: 'Timeline take recorder' });
  await takes.getByLabel('Import timeline audio file').setInputFiles({
    name: 'Circuit-Bloom.wav', mimeType: 'audio/wav', buffer: mix,
  });
  await expect(takes.getByRole('status')).toContainText('added at beat');
  const timeline = page.getByRole('region', { name: 'Timeline export' });
  await action(timeline, 'Export timeline WAV').click();
  const rendered = await savedPreview(page);
  expect(downloads).toHaveLength(1);
  expectAudiblePcm16(await fileBytes(page, rendered), 'Timeline master');
  await close(receipt(page));

  await page.getByText('Project audio & storage', { exact: true }).click();
  const original = await fileBytes(page, action(page, 'Download original WAV'));
  expect(original.equals(mix)).toBe(true);
  await close(receipt(page));
  const desk = await project(page);
  await desk.getByLabel('When a WAV is ready').selectOption('automatic');
  await close(desk);
  const automatic = await fileBytes(page, action(timeline, 'Export timeline WAV'));
  expectAudiblePcm16(automatic, 'Automatic Timeline master');
  expect(downloads).toHaveLength(4);
});
