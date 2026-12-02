import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

async function command(page: Page, label: string) {
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Find a command' });
  const search = dialog.getByRole('searchbox', { name: 'Search commands' });
  await expect(search).toBeFocused();
  await search.fill(label);
  await search.press('Enter');
  await expect(dialog).toBeHidden();
}

test('command search starts and finishes an audible take and returns focus after download', async ({ page }, testInfo) => {
  await page.goto('/?workspace=legacy');
  await command(page, 'Record WAV');
  await expect(page.getByRole('button', { name: 'Finish WAV', exact: true })).toBeVisible();
  await command(page, 'Focus playable keys');
  const key = page.locator('#performance-keys [data-pitch]').first();
  await expect(key).toBeFocused();
  await page.keyboard.down('Enter');
  await expect(page.getByTestId('synth-voice-count')).toHaveText('1 voice');
  await page.waitForTimeout(350);
  await page.keyboard.up('Enter');
  await expect(page.getByTestId('synth-voice-count')).toHaveText('0 voices');
  const [take] = await Promise.all([page.waitForEvent('download'), command(page, 'Finish WAV')]);
  const pcm = await readFile((await take.path())!);
  expect(pcm.toString('ascii', 0, 4)).toBe('RIFF');
  let peak = 0;
  for (let at = 44; at < pcm.length; at += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(at)));
  expect(peak).toBeGreaterThan(100);
  const receipt = page.getByRole('dialog', { name: 'Your WAV recording' });
  const download = receipt.getByRole('link', { name: 'Download WAV' });
  await expect(download).toBeFocused();
  await expect(download).toHaveAccessibleDescription(take.suggestedFilename());
  const heading = receipt.getByRole('heading', { name: 'Your WAV recording', exact: true });
  const documentFocused = () => page.evaluate(() => document.hasFocus());
  const initialWindowFocus = await documentFocused();
  if (!initialWindowFocus) {
    await page.bringToFront();
    await heading.click();
  }
  // Verify the real keyboard-activated link even when the first download raised browser UI.
  const [copy] = await Promise.all([page.waitForEvent('download'), download.press('Enter')]);
  const duplicate = await readFile((await copy.path())!);
  const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const copyWindowFocus = await documentFocused();
  await testInfo.attach('wav-downloads', {
    contentType: 'application/json',
    body: JSON.stringify({
      initialWindowFocus, copyWindowFocus, bytes: pcm.length, duplicateBytes: duplicate.length,
      pcmPeak: peak, originalSha256: sha256(pcm), duplicateSha256: sha256(duplicate),
    }),
  });
  expect(duplicate.equals(pcm), 'Both disk downloads must contain exactly the same PCM').toBe(true);
  // Edge can display its native Downloads surface after the file reaches disk. Re-enter
  // the receipt as a user would, without assigning focus to the expected return key.
  await page.bringToFront();
  await heading.click();
  await expect.poll(documentFocused).toBe(true);
  await expect(receipt).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(receipt).toBeHidden();
  await expect(key).toBeFocused();
});

test('focus command opens Studio play-along and lands on the active piano or pad', async ({ page }) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const rack = page.locator('details.play-along');
  await expect(rack).toBeAttached();
  await expect(rack.locator('[data-pitch]').first()).toBeHidden();
  await command(page, 'Focus playable keys');
  await expect(rack.locator('[data-pitch]').first()).toBeFocused();
  await rack.getByRole('button', { name: 'Pads', exact: true }).click();
  await command(page, 'Focus playable keys');
  await expect(rack.locator('[data-pad]').first()).toBeFocused();
});
