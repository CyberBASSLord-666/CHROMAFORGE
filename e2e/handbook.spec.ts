import { expect, test } from '@playwright/test';
test('search the offline handbook and switch to replayable lessons', async ({ page }) => {
  await page.goto('/');
  const openBook = page.getByRole('button', { name: 'Musician’s handbook', exact: true });
  await openBook.click();
  await page.keyboard.press('Escape');
  await expect(openBook).toBeFocused();
  await openBook.click();
  const book = page.getByRole('dialog', { name: 'Musician’s handbook' });
  await book.getByRole('searchbox', { name: 'Search handbook' }).fill('aftertouch');
  await expect(book.getByRole('article')).toContainText(/aftertouch/i);
  await book.getByRole('searchbox', { name: 'Search handbook' }).fill('xunmatchablex');
  await expect(book.getByRole('status')).toContainText('No matching chapter');
  await book.getByRole('button', { name: 'Interactive lessons' }).click();
  await expect(page.getByRole('dialog', { name: 'Learn CHROMAFORGE' })).toBeVisible();
});
