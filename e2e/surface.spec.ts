import { test, expect } from '@playwright/test';

test('can retry a failed audio start and resume after output suspension', async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.AudioContext;
    let first = true;
    window.AudioContext = new Proxy(Native, {
      construct(ctor, args) {
        if (first) {
          first = false;
          throw new DOMException('Simulated output device unavailable', 'NotSupportedError');
        }
        const ctx = Reflect.construct(ctor, args) as AudioContext;
        Object.assign(window, { testAudio: ctx });
        return ctx;
      },
    });
  });
  await page.goto('/?workspace=legacy');
  const start = page.getByRole('button', { name: 'Start audio', exact: true });
  await start.click();
  await expect(page.locator('.toast')).toContainText('Simulated output device unavailable');
  await start.click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  await page.evaluate(() => (window as unknown as { testAudio: AudioContext }).testAudio.suspend());
  await page.getByRole('button', { name: 'Resume audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  await page.keyboard.down('g');
  await expect(page.locator('.cf-field-voices')).toContainText('1 voice');
  await page.keyboard.up('g');
});

test('phone viewport fits the instrument; XY, macro reset, pad chord and Panic work', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?workspace=legacy');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  const heat = page.getByRole('slider', { name: 'Heat', exact: true });
  const saved = await heat.getAttribute('aria-valuenow');
  await heat.focus();
  await page.keyboard.press('PageUp');
  expect(await heat.getAttribute('aria-valuenow')).not.toBe(saved);
  await page.keyboard.press('Home');
  await expect(heat).toHaveAttribute('aria-valuenow', saved!);
  const xRead = page.locator('.cf-field-footer em').first(),
    before = await xRead.textContent();
  await page.getByRole('group', { name: /XY performance surface/ }).press('ArrowLeft');
  await expect(xRead).not.toHaveText(before!);
  await page.getByLabel('Field palette').selectOption('aurora');
  await page.getByRole('button', { name: 'Pads', exact: true }).click();
  const pad = page.getByRole('button', { name: /Cmaj7/ });
  await pad.focus();
  await page.keyboard.down('Space');
  // The canvas pauses offscreen while a narrow phone is scrolled to its pads.
  // The illuminated key and audio status both follow the running worklet.
  await expect(pad).toHaveClass(/lit/);
  await expect(page.locator('.statusbar')).toContainText('4 voices');
  await page.keyboard.up('Space');
  await page.getByRole('button', { name: 'Panic', exact: true }).click();
  await expect(page.locator('.statusbar')).toContainText('0 voices');
});
