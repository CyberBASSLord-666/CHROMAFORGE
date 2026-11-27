import { expect, type Page } from '@playwright/test';

export async function dismissWavReceipt(page: Page, expectedFilename: string) {
  const receipt = page.getByRole('dialog', { name: 'Your WAV recording', exact: true });
  await expect(receipt.getByRole('link', { name: 'Download WAV', exact: true })).toHaveAttribute(
    'download',
    expectedFilename,
  );
  await receipt.getByRole('button', { name: 'Close dialog', exact: true }).click();
}
