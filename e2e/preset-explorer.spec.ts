import { expect, test } from '@playwright/test';
import { FACTORY_PRESETS } from '../src/model/presets';

test('keyboard browsing reaches the last sound, auditions without loading, stars it and recalls it', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const browse = page.getByRole('button', { name: /Browse presets/ });
  await browse.click();
  const rack = page.getByRole('dialog', { name: 'Preset browser' });
  const search = rack.getByRole('searchbox', { name: 'Search presets' });
  await search.press('ArrowDown');
  await page.keyboard.press('End');
  const last = FACTORY_PRESETS.at(-1)!;
  const focused = rack.locator('.cd-preset:focus');
  await expect(focused).toContainText(last.name);
  await focused.press('Space');
  await expect(rack.getByText('Auditioned ' + last.name + '.', { exact: true })).toBeVisible();
  await expect(rack.getByLabel('Preset name')).toHaveValue('Prism Current');
  await focused.press('f');
  await expect(
    rack.getByRole('button', { name: 'Unfavorite ' + last.name, exact: true }),
  ).toBeVisible();
  await focused.press('Enter');
  await expect(rack.getByLabel('Preset name')).toHaveValue(last.name);
  await rack.getByRole('button', { name: 'Recent', exact: true }).click();
  await expect(rack.locator('.cd-preset')).toHaveCount(1);
  await page.reload();
  await browse.click();
  await rack.getByRole('button', { name: 'Recent', exact: true }).click();
  await expect(rack.locator('.cd-preset')).toContainText(last.name);
});
test('windowed results, family filters and template pickers remain reachable on phone, landscape and ultrawide', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: /Browse presets/ }).click();
  const bank = page.getByRole('dialog', { name: 'Preset browser' }),
    rows = bank.locator('.cd-preset');
  await expect(rows).toHaveCount(24);
  await bank.getByRole('button', { name: 'Show 24 more' }).click();
  await expect(rows).toHaveCount(48);
  await bank.getByRole('button', { name: 'Next results' }).click();
  await expect(rows).toHaveCount(24);
  await bank.getByLabel('Jump to results').selectOption({ index: 3 });
  await expect(rows.first()).toContainText(FACTORY_PRESETS[72].name);
  for (const viewport of [
    { width: 320, height: 640 },
    { width: 740, height: 350 },
    { width: 2560, height: 1080 },
  ]) {
    await page.setViewportSize(viewport);
    expect(
      await bank.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().width <= innerWidth,
      ),
    ).toBe(true);
    expect(await bank.locator('.cd-list').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
  }
  await bank.getByLabel('Sound family').selectOption('Cobalt Stack');
  expect(await rows.count()).toBeGreaterThan(1);
  for (const text of await rows.allTextContents()) expect(text).toContain('Cobalt Stack');
  await bank.getByLabel('Search presets').fill('not a sound');
  await expect(bank.getByText('No matching sounds', { exact: true })).toBeVisible();
  await bank.getByRole('button', { name: 'Clear filters' }).click();
  await expect(rows).toHaveCount(24);
  await bank.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await studio.getByRole('button', { name: 'Add track', exact: true }).click();
  const picker = studio.getByRole('combobox', { name: 'Track sound', exact: true });
  expect(await picker.locator('option').count()).toBeLessThanOrEqual(33);
  const target = FACTORY_PRESETS.at(-1)!;
  await studio.getByLabel('Search track sound').fill(target.name);
  await picker.selectOption(target.id);
  await expect(picker).toHaveValue(target.id);
});

test('transfers a versioned user-preset bank between fresh devices and rejects a malformed collection atomically', async ({
  page,
  browser,
}) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: /Browse presets/ }).click();
  const source = page.getByRole('dialog', { name: 'Preset browser' });
  await source.getByLabel('Preset name', { exact: true }).fill('Pocket keys');
  await source.getByRole('button', { name: 'Save as user preset' }).click();
  await source.getByText('Preset bank backup', { exact: true }).click();
  const downloading = page.waitForEvent('download');
  await source.getByRole('button', { name: 'Export preset bank' }).click();
  const path = (await (await downloading).path())!;
  const context = await browser.newContext();
  try {
    const target = await context.newPage();
    await target.goto(page.url());
    await target.getByRole('button', { name: /Browse presets/ }).click();
    const bank = target.getByRole('dialog', { name: 'Preset browser' });
    await bank.getByText('Preset bank backup', { exact: true }).click();
    const input = bank.getByLabel('Import preset bank');
    await input.setInputFiles(path);
    await expect(bank.getByText('1 to add · 0 already on this device.')).toBeVisible();
    await bank.getByRole('button', { name: 'Add presets to library' }).click();
    await expect(bank.getByText('Imported 1 presets. 0 duplicates skipped.')).toBeVisible();
    await expect(bank.getByLabel('Preset name', { exact: true })).toHaveValue('Prism Current');
    await input.setInputFiles(path);
    await expect(bank.getByText('0 to add · 1 already on this device.')).toBeVisible();
    await input.setInputFiles({
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"format":"chromaforge.preset-bank","version":1,"patches":[{}]}'),
    });
    await expect(bank.getByRole('button', { name: 'Add presets to library' })).toHaveCount(0);
    await bank.getByRole('button', { name: 'My presets', exact: true }).click();
    await expect(bank.locator('.cd-preset')).toHaveCount(1);
    await expect(bank.locator('.cd-preset')).toContainText('Pocket keys');
  } finally {
    await context.close();
  }
});
