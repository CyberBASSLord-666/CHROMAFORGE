import { test, expect } from '@playwright/test';
import { encodeWav } from '../src/audio/wav';
import { readFile } from 'node:fs/promises';

test('a drum WAV yields an editable named project groove with its performed accents', async ({
  page,
}) => {
  const rate = 16000,
    pcm = new Int16Array(rate * 2 * 2);
  for (const [at, accent] of [
    [0.1, 1],
    [0.39, 0.4],
    [0.6, 0.8],
    [0.89, 0.3],
  ])
    for (let i = 0; i < 320; i++)
      pcm[2 * (rate * at + i)] = Math.round(accent * 20000 * Math.cos(i * 0.4) * Math.exp(-i / 55));
  await page.goto('/?workspace=legacy');
  const editor = page.locator('.phrase-editor');
  await editor.locator(':scope > summary').click();
  const pool = editor.locator('.pe-grooves');
  await pool.locator(':scope > summary').click();
  await pool.getByText('Extract a groove from a drum WAV', { exact: true }).click();
  await pool.getByLabel('Recording tempo (BPM)').fill('120');
  await pool
    .getByLabel('Drum loop WAV')
    .setInputFiles({
      name: 'Swing pocket.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from(await encodeWav([pcm.buffer], rate).arrayBuffer()),
    });
  await pool.getByRole('button', { name: 'Extract audio groove' }).click();
  // Allow the audio analysis worker to start on a busy machine before checking its musical output.
  await expect(pool.getByText('Extracted timing and accents from 4 attacks.')).toBeVisible({
    timeout: 20000,
  });
  await expect(
    pool
      .getByRole('combobox', { name: 'Project groove', exact: true })
      .getByRole('option', { selected: true }),
  ).toHaveText('Swing pocket');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export JSON/ }).click();
  const project = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(project.grooves[0].steps[1].offset).toBeCloseTo(0.16, 1);
  expect(project.grooves[0].steps[1].velocity).toBeCloseTo(0.4, 1);
});
