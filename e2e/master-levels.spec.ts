import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { measureMasterLevels } from '../src/audio/masterLevels';

test('analyze the finished stereo WAV on demand while its download remains available', async ({
  page,
}) => {
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await page.keyboard.down('a');
  await page.waitForTimeout(800);
  await page.keyboard.up('a');
  const receipt = page.getByRole('dialog', { name: 'Your WAV recording' });
  const pendingDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Finish WAV', exact: true }).click();
  const download = await pendingDownload;
  // Edge may open its browser-managed Downloads page. Resume the instrument as a musician would.
  await page.bringToFront();
  const wav = await readFile((await download.path())!);
  const expected = await measureMasterLevels(new Blob([new Uint8Array(wav)]));
  expect(expected.integratedLufs).not.toBeNull();
  await expect(receipt.getByRole('link', { name: 'Download WAV' })).toBeVisible();
  await receipt.getByRole('button', { name: 'Analyze recording levels' }).click();
  const started = Date.now();
  const measurements = receipt.getByLabel('Measured file levels');
  await expect(measurements).toContainText(expected.integratedLufs!.toFixed(1) + ' LUFS', {
    timeout: 15000,
  });
  await test.info().attach('file-analysis-timing', {
    body: JSON.stringify({ wavBytes: wav.length, elapsedMs: Date.now() - started }),
    contentType: 'application/json',
  });
  await expect(measurements).toContainText(expected.truePeakDbtp!.toFixed(1) + ' dBTP');
  await expect(measurements).toContainText(expected.samplePeakDbfs!.toFixed(1) + ' dBFS');
  await expect(receipt.getByRole('link', { name: 'Download WAV' })).toBeEnabled();
});
