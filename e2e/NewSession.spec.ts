import { expect, test, type Page } from '@playwright/test';

async function openDesk(page: Page) {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  return page.getByRole('dialog', { name: 'Project desk' });
}

test('saved-session selection and explicit New survive reload without removing prior saves', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const desk = await openDesk(page);
  await desk.getByLabel('Session name').fill('First session');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await desk.getByLabel('Session name').fill('Second session');
  await desk.getByRole('button', { name: 'Save as copy' }).click();
  await expect(desk.getByRole('button', { name: /Second session/ })).toBeVisible();
  await desk.getByRole('button', { name: /First session/ }).click();
  await expect(desk).toHaveCount(0);
  await page.reload();
  await openDesk(page);
  await expect(desk.getByLabel('Session name')).toHaveValue('First session');
  await desk.getByRole('button', { name: 'New session', exact: true }).click();
  await expect(desk).toHaveCount(0);
  await page.reload();
  await openDesk(page);
  await expect(desk.getByLabel('Session name')).toHaveValue('Untitled session');
  await expect(desk.getByRole('button', { name: /First session/ })).toBeVisible();
  await expect(desk.getByRole('button', { name: /Second session/ })).toBeVisible();
});

test('New session preserves unsaved changes on Cancel or save failure, then supports save-first and discard', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const desk = await openDesk(page);
  await desk.getByLabel('Session name').fill('Keep this performance');
  const create = desk.getByRole('button', { name: 'New session', exact: true });
  const confirm = desk.getByRole('group', { name: 'Unsaved changes' });
  await create.click();
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(desk.getByLabel('Session name')).toHaveValue('Keep this performance');
  await create.click();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key.startsWith('chromaforge.session.v1.')) {
        Storage.prototype.setItem = original;
        throw new DOMException('Test storage quota exceeded', 'QuotaExceededError');
      }
      return original.call(this, key, value);
    };
  });
  await confirm.getByRole('button', { name: 'Save and continue' }).click();
  await expect(desk.getByText(/Save failed.*quota/i)).toBeVisible();
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Save and continue' }).click();
  await expect(desk).toHaveCount(0);
  await openDesk(page);
  await expect(desk.getByLabel('Session name')).toHaveValue('Untitled session');
  await expect(desk.getByRole('button', { name: /Keep this performance/ })).toBeVisible();
  await desk.getByLabel('Session name').fill('Discard this performance');
  await create.click();
  await confirm.getByRole('button', { name: 'Discard changes' }).click();
  await expect(desk).toHaveCount(0);
  await openDesk(page);
  await expect(desk.getByLabel('Session name')).toHaveValue('Untitled session');
  await expect(desk.getByRole('button', { name: /Discard this performance/ })).toHaveCount(0);
  await expect(desk.getByRole('button', { name: /Keep this performance/ })).toBeVisible();
});
