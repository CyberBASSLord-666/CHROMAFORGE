import { expect, type Page } from '@playwright/test';

export async function dismissWavReceipt(page: Page, expectedFilename: string) {
  const receipt = page.getByRole('dialog', { name: 'Your WAV recording', exact: true });
  await expect(receipt.getByRole('link', { name: 'Download WAV', exact: true })).toHaveAttribute(
    'download',
    expectedFilename,
  );
  await receipt.getByRole('button', { name: 'Close dialog', exact: true }).click();
}

export async function expectSavedExports(
  page: Page,
  source: 'Studio export' | 'Timeline export',
  count: number,
) {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Project desk' })
    .getByRole('button', { name: 'Recordings', exact: true })
    .click();
  const shelf = page.getByRole('dialog', { name: 'Recordings', exact: true });
  await shelf.getByRole('searchbox', { name: 'Search recordings' }).fill(source);
  await expect(shelf.getByRole('listitem')).toHaveCount(count);
}
