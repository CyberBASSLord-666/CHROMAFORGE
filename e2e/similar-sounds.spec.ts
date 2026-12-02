import { expect, test } from '@playwright/test';

test('discover, audition and pivot similar sounds, then restore the original filtered shelf', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: /Browse presets/ }).click();
  const shelf = page.getByRole('dialog', { name: 'Preset browser' });
  await shelf.getByLabel('Sound pack').selectOption('Mainstage');
  await shelf.getByLabel('Sound category').selectOption('Lead');
  const names = shelf.locator('.cd-preset strong');
  const original = await names.allTextContents();
  expect(original.length).toBeGreaterThan(2);
  const sort = shelf.getByRole('button', { name: 'Similar sounds', exact: true });
  await sort.click();
  await expect(sort).toHaveAttribute('aria-pressed', 'true');
  const candidate = (await names.first().textContent())!;
  await shelf.getByRole('button', { name: 'Audition ' + candidate, exact: true }).click();
  await expect(shelf.getByLabel('Preset name')).toHaveValue('Prism Current');
  await shelf.locator('.cd-preset').first().click();
  await shelf.getByRole('button', { name: 'Compare with ' + candidate, exact: true }).click();
  await expect(shelf.locator('.cd-similar-info strong')).toHaveText(candidate);
  expect(await names.allTextContents()).not.toContain(candidate);
  await sort.click();
  await expect(sort).toHaveAttribute('aria-pressed', 'false');
  expect(await names.allTextContents()).toEqual(original);
  await expect(shelf.getByLabel('Sound pack')).toHaveValue('Mainstage');
  await expect(shelf.getByLabel('Sound category')).toHaveValue('Lead');
});
