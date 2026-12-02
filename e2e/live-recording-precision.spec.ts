import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

for (const [precision, formatId, bits] of [
  ['pcm24', 1, 24],
  ['float32', 3, 32],
] as const) {
  test('live recording, receipt and last WAV retain ' + precision + ' after reloading', async ({ page }) => {
    if (precision === 'pcm24') await page.setViewportSize({ width: 320, height: 568 });
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto('/?workspace=legacy');
    await button('Project').click();
    await page.getByText('Live WAV recording settings', { exact: true }).click();
    await page.getByLabel('Recording precision').selectOption(precision);
    expect(await fits()).toBe(true);
    await button('Close dialog').click();
    await button('Record WAV').click();
    await button('Finish WAV').waitFor();
    await button('Pads').click();
    const pad = page.getByRole('button', { name: /^Pad 1,/ });
    await pad.scrollIntoViewIfNeeded();
    const box = await pad.boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await expect(pad).toHaveClass(/lit/);
    await page.waitForTimeout(280);
    await page.mouse.up();
    const [download] = await Promise.all([page.waitForEvent('download'), button('Finish WAV').click()]);
    const bytes = await readFile((await download.path())!);
    expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
    expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8);
    expect(bytes.readUInt16LE(20)).toBe(formatId);
    expect(bytes.readUInt16LE(22)).toBe(2);
    expect(bytes.readUInt16LE(34)).toBe(bits);
    const data = bytes.indexOf('data', 36) + 8;
    expect(data).toBe(bits === 32 ? 58 : 44);
    const stride = bits / 8;
    expect((bytes.length - data) % (stride * 2)).toBe(0);
    let peak = 0, fineSamples = 0;
    for (let i = data; i < bytes.length; i += stride) {
      const sample = bits === 32 ? bytes.readFloatLE(i) : bytes.readIntLE(i, 3) / 8388608;
      peak = Math.max(peak, Math.abs(sample));
      if (Math.abs(sample * 32768 - Math.round(sample * 32768)) > 0.01) fineSamples++;
    }
    expect(peak).toBeGreaterThan(0.01);
    expect(fineSamples).toBeGreaterThan(300);
    let receipt = page.getByRole('dialog', { name: 'Your WAV recording' });
    await expect(receipt.getByText(new RegExp(bits + '-bit ' + (bits === 32 ? 'float' : 'PCM')))).toBeVisible();
    await expect(receipt.getByText(/reopen this recording/)).toBeVisible();
    expect(await fits()).toBe(true);
    await page.reload();
    await button('Project').click();
    await page.getByText('Live WAV recording settings', { exact: true }).click();
    await expect(page.getByLabel('Recording precision')).toHaveValue(precision);
    await button('Last WAV').click();
    receipt = page.getByRole('dialog', { name: 'Your WAV recording' });
    const [recovered] = await Promise.all([page.waitForEvent('download'), receipt.getByRole('link', { name: 'Download WAV' }).click()]);
    expect((await readFile((await recovered.path())!)).equals(bytes)).toBe(true);
  });
}
