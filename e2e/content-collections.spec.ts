import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function browserPanel(page: Page, kind: 'sounds' | 'demos') {
  await page
    .getByRole('button', {
      name: kind === 'sounds' ? /Browse presets/ : 'Browse demo songs',
      exact: kind === 'demos',
    })
    .click();
  return page.getByRole('dialog', { name: kind === 'sounds' ? 'Preset browser' : 'Demo songs' });
}
async function openManager(panel: Locator) {
  await panel.getByRole('button', { name: 'Collections', exact: true }).click();
}
test('a mixed set survives reload and transfers to another browser; removing a membership keeps the underlying sound', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/');
  const bank = await browserPanel(page, 'sounds');
  const tag = bank.getByRole('button', { name: 'Collections for Prism Current', exact: true });
  await tag.focus();
  await tag.press('Enter');
  await expect(bank.getByRole('heading', { name: 'Collections for Prism Current' })).toBeFocused();
  await bank.getByLabel('New collection name').fill('Opening set');
  await bank.getByRole('button', { name: 'Create and add item' }).click();
  await expect(bank.getByRole('checkbox', { name: 'Opening set' })).toBeChecked();
  await bank.getByRole('button', { name: 'Done with collections' }).click();
  await expect(tag).toBeFocused();

  await bank.getByLabel('Preset name', { exact: true }).fill('Opening air');
  await bank.getByRole('button', { name: 'Save as user preset' }).click();
  await bank.getByRole('button', { name: 'My presets', exact: true }).click();
  await bank.getByRole('button', { name: 'Collections for Opening air' }).click();
  await bank.getByRole('checkbox', { name: 'Opening set' }).check();
  await bank.getByRole('button', { name: 'Done with collections' }).click();
  await bank.getByRole('button', { name: 'Close dialog' }).click();
  const demos = await browserPanel(page, 'demos');
  await demos.getByRole('button', { name: 'Collections for Tidal Thread' }).click();
  await demos.getByRole('checkbox', { name: 'Opening set' }).check();
  await demos.getByRole('button', { name: 'Done with collections' }).click();
  await demos.getByLabel('Filter by collection').selectOption({ label: 'Opening set' });
  await expect(demos.locator('.demo-song-list article')).toHaveCount(1);
  await expect(demos.locator('.demo-song-list h4')).toHaveText('Tidal Thread');
  await demos.getByLabel('Filter by collection').selectOption('');
  await demos.getByLabel('Search demo songs').fill('Opening tidal');
  await expect(demos.locator('.demo-song-list h4')).toHaveText('Tidal Thread');
  await page.reload();
  await browserPanel(page, 'sounds');
  await bank.getByLabel('Filter by collection').selectOption({ label: 'Opening set' });
  await expect(bank.locator('.cd-preset')).toHaveCount(2);
  await bank.getByLabel('Search presets').fill('opening prism');
  await expect(bank.locator('.cd-preset')).toHaveCount(1);
  await expect(bank.locator('.cd-preset')).toContainText('Prism Current');
  await openManager(bank);
  await bank.getByLabel('Manage collection').selectOption({ label: 'Opening set' });
  await bank.getByLabel('Collection name', { exact: true }).fill('Encore set');
  await bank.getByRole('button', { name: 'Rename collection' }).click();
  await expect(bank.getByLabel('Filter by collection').locator('option:checked')).toHaveText(
    'Encore set',
  );
  await bank.getByText('Transfer collections', { exact: true }).click();
  const pending = page.waitForEvent('download');
  await bank.getByRole('button', { name: 'Export collections' }).click();
  const file = await pending,
    path = (await file.path())!;
  const payload = JSON.parse((await readFile(path)).toString());
  expect(payload.collections).toHaveLength(1);
  expect(payload.collections[0].members).toHaveLength(3);
  expect(await bank.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  const remote = await browser.newContext({ viewport: { width: 320, height: 700 } });
  try {
    const target = await remote.newPage();
    await target.goto(page.url());
    const library = await browserPanel(target, 'demos');
    await openManager(library);
    await library.getByText('Transfer collections', { exact: true }).click();
    await library.getByLabel('Import collections').setInputFiles(path);
    await expect(library.getByText('Imported 1 collection.')).toBeVisible();
    await library.getByLabel('Filter by collection').selectOption({ label: 'Encore set' });
    await expect(library.locator('.demo-song-list h4')).toHaveText('Tidal Thread');
    await library.getByLabel('Import collections').setInputFiles({
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{}'),
    });
    await expect(library.getByRole('alert')).toContainText('Choose a CHROMAFORGE collections file');
    await expect(library.locator('.demo-song-list h4')).toHaveText('Tidal Thread');
    await library.getByRole('button', { name: 'Close dialog' }).click();
    const sounds = await browserPanel(target, 'sounds');
    await sounds.getByLabel('Filter by collection').selectOption({ label: 'Encore set' });
    await expect(sounds.locator('.cd-preset')).toHaveCount(1);
    await sounds
      .getByRole('button', { name: 'Collections for Prism Current', exact: true })
      .click();
    await sounds.getByRole('checkbox', { name: 'Encore set' }).uncheck();
    await expect(sounds.locator('.cd-preset')).toHaveCount(0);
    await sounds.getByRole('button', { name: 'Done with collections' }).click();
    await expect(sounds.getByRole('button', { name: 'Collections', exact: true })).toBeFocused();
    await openManager(sounds);
    await sounds.getByLabel('Manage collection').selectOption({ label: 'Encore set' });
    await sounds.getByRole('button', { name: 'Delete collection', exact: true }).click();
    await sounds.getByRole('button', { name: 'Confirm delete collection', exact: true }).click();
    await expect(sounds.getByLabel('Filter by collection')).toHaveCount(0);
    await expect(sounds.locator('.cd-preset').first()).toBeVisible();
  } finally {
    await remote.close();
  }
});

test('two library tabs keep concurrent memberships and a failed write leaves the saved group intact', async ({
  page,
  context,
}) => {
  await page.goto('/');
  const sounds = await browserPanel(page, 'sounds');
  await openManager(sounds);
  await sounds.getByLabel('New collection name').fill('Night shift');
  await sounds.getByRole('button', { name: 'Create collection', exact: true }).click();
  await expect(sounds.getByText('Created Night shift.')).toBeVisible();
  await sounds.getByRole('button', { name: 'Done with collections' }).click();
  const second = await context.newPage();
  await second.goto(page.url());
  const demos = await browserPanel(second, 'demos');
  await Promise.all([
    sounds.getByRole('button', { name: 'Collections for Prism Current' }).click(),
    demos.getByRole('button', { name: 'Collections for Tidal Thread' }).click(),
  ]);
  const left = sounds.getByRole('checkbox', { name: 'Night shift' }),
    right = demos.getByRole('checkbox', { name: 'Night shift' });
  await Promise.all([left.check(), right.check()]);
  await expect(left).toBeChecked();
  await expect(right).toBeChecked();
  const count = () =>
    page.evaluate(() => {
      const data = JSON.parse(localStorage.getItem('chromaforge.content-collections.v1')!);
      return data.collections[0].members.length;
    });
  await expect.poll(count).toBe(2);
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'chromaforge.content-collections.v1') throw Error('Storage quota reached.');
      return original.call(this, key, value);
    };
  });
  await left.click();
  await expect(sounds.getByRole('alert')).toHaveText('Storage quota reached.');
  await expect(left).toBeChecked();
  expect(await count()).toBe(2);
});
