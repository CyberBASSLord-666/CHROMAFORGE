import { expect, test, type Page } from '@playwright/test';

async function presets(page: Page) {
  await page.getByRole('button', { name: /Browse presets/ }).click();
  return page.getByRole('dialog', { name: 'Preset browser' });
}
async function recordings(page: Page) {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Project desk' })
    .getByRole('button', { name: 'Recordings', exact: true })
    .click();
  return page.getByRole('dialog', { name: 'Recordings', exact: true });
}

test('saved searches restore library filters and similarity order, persist separately for recordings, and undo removal', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const shelf = await presets(page);
  await shelf.getByLabel('Sound pack').selectOption('Mainstage');
  await shelf.getByLabel('Sound category').selectOption('Lead');
  await shelf.getByRole('button', { name: 'Similar sounds' }).click();
  const original = await shelf.locator('.cd-preset strong').allTextContents();
  expect(original.length).toBeGreaterThan(2);
  await shelf.locator('.cf-saved-searches summary').click();
  await shelf.getByLabel('Search name').fill('Festival leads');
  await shelf.getByRole('button', { name: 'Save current search' }).click();
  await expect(shelf.getByLabel('Saved search', { exact: true })).toHaveValue('Festival leads');
  await shelf.getByLabel('Search name').fill('FESTIVAL LEADS');
  await shelf.getByRole('button', { name: 'Save current search' }).click();
  await expect(shelf.getByRole('alert')).toContainText('already in use');
  await page.reload();
  const audio = await recordings(page);
  await audio.getByLabel('Search recordings').fill('Live performance');
  await audio.locator('.cf-saved-searches summary').click();
  await expect(audio.locator('.cf-saved-searches select')).toHaveCount(0);
  await audio.getByLabel('Search name').fill('My live takes');
  await audio.getByRole('button', { name: 'Save current search' }).click();
  await audio.getByLabel('Search recordings').fill('unrelated');
  await audio.getByRole('button', { name: 'Apply search' }).click();
  await expect(audio.getByLabel('Search recordings')).toHaveValue('Live performance');
  await page.reload();
  await page.setViewportSize({ width: 360, height: 800 });
  await presets(page);
  await shelf.locator('.cf-saved-searches summary').click();
  await shelf.getByLabel('Saved search', { exact: true }).selectOption('Festival leads');
  await shelf.getByRole('button', { name: 'Apply search' }).click();
  await expect(shelf.getByLabel('Sound pack')).toHaveValue('Mainstage');
  await expect(shelf.getByLabel('Sound category')).toHaveValue('Lead');
  await expect(shelf.getByRole('button', { name: 'Similar sounds' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(shelf.locator('.cd-preset strong')).toHaveText(original);
  const action = shelf.getByRole('button', { name: 'Remove search' });
  await action.click();
  await expect(shelf.locator('.cf-saved-searches select')).toHaveCount(0);
  await shelf.getByRole('button', { name: 'Undo removal' }).click();
  await expect(shelf.getByLabel('Saved search', { exact: true })).toHaveValue('Festival leads');
  expect(
    await shelf.locator('.cf-saved-searches').evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
});
