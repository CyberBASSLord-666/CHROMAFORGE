import { test, expect } from '@playwright/test';

test('a delayed or missing instrument script leaves a usable reload path at phone size', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route('**/assets/index-*.js', (route) => route.abort('failed'));
  await page.goto('/?workspace=legacy');
  await expect(page.getByRole('heading', { name: 'Opening CHROMAFORGE' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Loading the instrument');
  await page.unroute('**/assets/index-*.js');
  await page.getByRole('link', { name: 'Reload instrument' }).click();
  await expect(page.getByRole('button', { name: 'Start audio', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Reload instrument' })).toHaveCount(0);
});
