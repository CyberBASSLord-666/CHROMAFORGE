import { expect, test } from '@playwright/test';
import { PRESET_LIBRARY_INFO } from '../src/model/presets';

test('browse the factory catalog progressively, audition without replacing a patch and reopen a saved favorite', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const browse = page.getByRole('button', { name: /Browse presets/ });
  await browse.click();
  const shelf = page.getByRole('dialog', { name: 'Preset browser' });
  await expect(
    shelf.getByText(PRESET_LIBRARY_INFO.total.toLocaleString('en-US') + ' sounds', { exact: true }),
  ).toBeVisible();
  await expect(shelf.locator('.cd-preset')).toHaveCount(24);
  await shelf.getByRole('button', { name: 'Show 24 more' }).click();
  await expect(shelf.locator('.cd-preset')).toHaveCount(48);
  await shelf.getByLabel('Sound pack', { exact: true }).selectOption('Mainstage');
  await shelf.getByLabel('Sound category', { exact: true }).selectOption('Lead');
  await shelf.getByRole('searchbox', { name: 'Search presets' }).fill('festival cobalt flare');
  await expect(shelf.locator('.cd-preset')).toHaveCount(1);
  const name = 'Cobalt Stack · Unison flare';
  const activeName = shelf.getByLabel('Preset name', { exact: true });
  await expect(activeName).toHaveValue('Prism Current');
  await shelf.getByRole('button', { name: 'Audition ' + name, exact: true }).click();
  await expect(shelf.getByText('Auditioned ' + name + '.', { exact: true })).toBeVisible();
  await expect(activeName).toHaveValue('Prism Current');
  await shelf.getByRole('button', { name: 'Favorite ' + name, exact: true }).click();
  await page.reload();
  await browse.click();
  await shelf.getByRole('button', { name: 'Favorites', exact: true }).click();
  await expect(shelf.locator('.cd-preset')).toHaveCount(1);
  await shelf.locator('.cd-preset').click();
  await expect(activeName).toHaveValue(name);
  await shelf.getByRole('button', { name: 'Unfavorite ' + name, exact: true }).click();
  await expect(shelf.locator('.cd-preset')).toHaveCount(0);
});
