import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('the rendered instrument exports its stereo performance with a valid PCM WAV header', async ({
  page,
}) => {
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Finish WAV', exact: true })).toBeVisible();
  for (const key of ['a', 'd', 'g']) await page.keyboard.down(key);
  await expect(page.locator('footer').getByText('3 voices', { exact: true })).toBeVisible();
  for (const key of ['a', 'd', 'g']) await page.keyboard.up(key);
  await expect(page.locator('footer').getByText('0 voices', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Finish WAV', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.wav$/i);
  const bytes = await readFile((await file.path())!);
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.toString('ascii', 8, 12)).toBe('WAVE');
  expect(bytes.readUInt16LE(20)).toBe(1);
  expect(bytes.readUInt16LE(22)).toBe(2);
  expect(bytes.readUInt16LE(34)).toBe(16);
  expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
  const frames = (bytes.length - 44) / 4,
    rate = bytes.readUInt32LE(24);
  expect(frames / rate).toBeGreaterThan(0.5);
  let peak = 0,
    stereoDifference = 0;
  for (let i = 44; i < bytes.length; i += 4) {
    const l = bytes.readInt16LE(i),
      r = bytes.readInt16LE(i + 2);
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    stereoDifference = Math.max(stereoDifference, Math.abs(l - r));
  }
  expect(peak).toBeGreaterThan(200);
  expect(peak).toBeLessThan(32767);
  expect(stereoDifference).toBeGreaterThan(10);
});
