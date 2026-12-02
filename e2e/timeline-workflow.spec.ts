import { dismissWavReceipt } from './wav-receipt';
import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
async function download(page: Page, text: string) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: text, exact: true }).click(),
  ]);
  if (text === 'Download original WAV') await dismissWavReceipt(page, file.suggestedFilename());
  return readFile((await file.path())!);
}
test('command search opens Timeline, a synth chord prints to an original WAV, and a small JSON backup restores its audio in a fresh profile', async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto('/?workspace=legacy');
  await page.keyboard.press('Control+k');
  const finder = page.getByRole('dialog', { name: 'Find a command' });
  await finder.getByRole('searchbox').fill('long takes');
  await finder.getByRole('searchbox').press('Enter');
  const inputs = page.getByRole('region', { name: 'Timeline take recorder' });
  await inputs.getByRole('combobox').first().selectOption('print');
  await inputs.getByRole('button', { name: 'Enable input' }).click();
  await inputs.getByRole('button', { name: 'Record take', exact: true }).click();
  await expect(inputs.getByRole('button', { name: 'Finish take' })).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: 'Workspace views' })
      .getByRole('button', { name: 'Studio', exact: true }),
  ).toBeDisabled();
  await page.keyboard.down('1');
  await page.waitForTimeout(760);
  await page.keyboard.up('1');
  await inputs.getByRole('button', { name: 'Finish take' }).click();
  await expect(inputs.getByRole('status')).toContainText('added at beat');
  await page.getByText('Project audio & storage', { exact: true }).click();
  const original = await download(page, 'Download original WAV');
  expect(original.toString('ascii', 0, 4)).toBe('RIFF');
  let peak = 0;
  for (let i = 44; i < original.length; i += 2)
    peak = Math.max(peak, Math.abs(original.readInt16LE(i)));
  expect(peak).toBeGreaterThan(100);
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const backup = await download(page, 'Export JSON');
  expect(JSON.parse(backup.toString()).format).toBe('chromaforge.portable-json');
  const second = await browser.newContext({ baseURL });
  try {
    const dest = await second.newPage();
    await dest.goto('/?workspace=legacy');
    await dest.getByRole('button', { name: 'Project', exact: true }).click();
    await dest
      .getByLabel('Import project JSON')
      .setInputFiles({ name: 'backed-up-song.json', mimeType: 'application/json', buffer: backup });
    await expect(dest.getByRole('dialog', { name: 'Project desk' })).toHaveCount(0);
    await dest.getByRole('button', { name: 'Timeline', exact: true }).click();
    await dest.getByText('Project audio & storage', { exact: true }).click();
    expect(digest(await download(dest, 'Download original WAV'))).toBe(digest(original));
  } finally {
    await second.close();
  }
});
