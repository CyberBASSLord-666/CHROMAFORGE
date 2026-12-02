import { expect, test } from '@playwright/test';
test('Studio stage shows audible mix pitches, keeps the arrangement transport and live keyboard, and clears on stop', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Load demo', exact: true }).click();
  await page.getByRole('button', { name: 'Mixer', exact: true }).click();
  await page.getByRole('button', { name: 'Solo Subduction', exact: true }).click();
  await page.getByRole('button', { name: 'Open Studio stage' }).click();
  await expect(page.getByRole('heading', { name: 'Studio stage', exact: true })).toBeVisible();
  const stage = page.getByRole('region', { name: 'Spectral field', exact: true }),
    voices = stage.locator('.cf-field-voices');
  await page.getByRole('button', { name: 'Play Studio arrangement', exact: true }).click();
  await expect(voices).toContainText(/[1-9]\d* voices?/);
  // Keep the transport running while moving between the stage and mixer.
  await page.getByRole('button', { name: 'Exit Studio stage' }).click();
  await page.getByRole('button', { name: 'Mute Subduction', exact: true }).click();
  await page.getByRole('button', { name: 'Open Studio stage' }).click();
  await expect(
    page.getByRole('button', { name: 'Stop Studio playback', exact: true }),
  ).toBeVisible();
  await expect(voices).toContainText('0 voices');
  await page.getByRole('button', { name: 'Exit Studio stage' }).click();
  await page.getByRole('button', { name: 'Solo Subduction', exact: true }).click();
  await page.getByRole('button', { name: 'Solo Circuit kit', exact: true }).click();
  await page.getByRole('button', { name: 'Open Studio stage' }).click();
  await expect(stage.locator('.cf-field-notes')).toContainText(/C2|D2|F♯2/);
  await page.getByRole('button', { name: 'Stop Studio playback', exact: true }).click();
  await expect(voices).toContainText('0 voices');
  await page.keyboard.down('a');
  await expect(voices).toContainText('1 voice');
  await page.keyboard.up('a');
  await page.getByRole('button', { name: 'Exit Studio stage' }).click();
  await expect(page.getByRole('region', { name: 'Multitrack studio' })).toBeVisible();
});
