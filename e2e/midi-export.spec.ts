import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('export a recorded computer-keyboard phrase as a Standard MIDI File', async ({ page }) => {
  await page.goto('./?workspace=legacy');
  const rack = page.getByRole('region', { name: 'Phrase looper' });
  const button = rack.getByRole('button', { name: 'Export MIDI' });
  await expect(button).toBeDisabled();
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  await rack.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(rack.locator('.cf-loop-state')).toHaveText('Recording');
  await page.keyboard.down('a');
  await expect(page.getByRole('button', { name: 'Play C3', exact: true })).toHaveClass(/lit/);
  await page.keyboard.up('a');
  await rack.getByRole('button', { name: 'Stop phrase' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  expect(download.suggestedFilename()).toBe('Chromaforge-120bpm-2bars.mid');
  const bytes = await readFile((await download.path())!);
  expect(bytes.subarray(0, 14).toString('hex')).toBe('4d546864000000060001000203c0');
  expect(bytes.includes(Buffer.from([0x90, 48]))).toBe(true);
  expect(bytes.includes(Buffer.from([0x80, 48, 64]))).toBe(true);
  await expect(page.getByText('MIDI phrase exported.', { exact: false })).toBeVisible();
});
