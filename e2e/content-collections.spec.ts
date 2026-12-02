import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';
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
  await page.goto('/?workspace=legacy');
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

// A storage event and the Web Lock grant can reach separate renderers in a different
// order. Keep each renderer's old value until its own write, as in the failing run.
async function retainPreWriteView(tab: Page) {
  await tab.evaluate(() => {
    const key = 'chromaforge.content-collections.v1';
    const read = Storage.prototype.getItem;
    const write = Storage.prototype.setItem;
    const snapshot = localStorage.getItem(key);
    let receivedOwnWrite = false;
    Storage.prototype.getItem = function (name) {
      if (this === localStorage && name === key && !receivedOwnWrite) return snapshot;
      return read.call(this, name);
    };
    Storage.prototype.setItem = function (name, value) {
      write.call(this, name, value);
      if (this === localStorage && name === key) receivedOwnWrite = true;
    };
  });
}

async function exportLibrary(page: Page, panel: Locator, testInfo: TestInfo, attachment: string) {
  await openManager(panel);
  await panel.getByText('Transfer collections', { exact: true }).click();
  const pending = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export collections' }).click();
  const download = await pending;
  const bytes = await readFile((await download.path())!);
  await testInfo.attach(attachment, { body: bytes, contentType: 'application/json' });
  const library = JSON.parse(bytes.toString('utf8'));
  expect(library.format).toBe('chromaforge.collections');
  expect(library.version).toBe(1);
  return library.collections as { id: string; name: string; members: string[] }[];
}

test('two library tabs keep concurrent memberships and a failed write leaves the saved group intact', async ({
  page,
  context,
}, testInfo) => {
  // Start with the exact wire format used by installations that have never opened
  // the transactional store. Use only this tab to seed the existing musician data.
  const legacy = {
    id: 'original-library',
    name: 'Hardware colors',
    members: ['sound:factory-subduction'],
  };
  const legacyRaw = JSON.stringify({ format: 'chromaforge.collections', version: 1, collections: [legacy] });
  await page.addInitScript((raw) => {
    if (!sessionStorage.getItem('collection-upgrade-fixture')) {
      localStorage.setItem('chromaforge.content-collections.v1', raw);
      sessionStorage.setItem('collection-upgrade-fixture', '1');
    }
  }, legacyRaw);
  await page.goto('/?workspace=legacy');
  const sounds = await browserPanel(page, 'sounds');
  await openManager(sounds);
  await expect(sounds.getByLabel('Filter by collection').locator('option')).toContainText([
    'All collections', 'Hardware colors',
  ]);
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
  const left = sounds.getByRole('checkbox', { name: 'Night shift' });
  const right = demos.getByRole('checkbox', { name: 'Night shift' });
  await Promise.all([retainPreWriteView(page), retainPreWriteView(second)]);
  await Promise.all([left.click(), right.click()]);
  await expect(sounds.getByText('Added to Night shift.', { exact: true })).toBeVisible();
  await expect(demos.getByText('Added to Night shift.', { exact: true })).toBeVisible();

  const fresh = await context.newPage();
  await fresh.goto(page.url());
  const reopened = await browserPanel(fresh, 'sounds');
  const groups = await exportLibrary(fresh, reopened, testInfo, 'after-concurrent-edits.json');
  const members = ['demo:tidal-thread', 'sound:factory-prism-current'];
  expect(groups).toHaveLength(2);
  expect(groups.find((g) => g.id === legacy.id)).toEqual(legacy);
  expect(groups.find((g) => g.name === 'Night shift')?.members.sort()).toEqual(members);
  await expect(left).toBeChecked();
  await expect(right).toBeChecked();
  const legacyAfter = await fresh.evaluate(() => localStorage.getItem('chromaforge.content-collections.v1'));
  expect(legacyAfter).toBe(legacyRaw);

  await reopened.getByRole('button', { name: 'Done with collections' }).click();
  await reopened.getByRole('button', { name: 'Collections for Prism Current' }).click();
  const otherPrism = reopened.getByRole('checkbox', { name: 'Night shift' });
  await otherPrism.uncheck();
  await expect(left).not.toBeChecked();
  await expect(right).toBeChecked();
  await otherPrism.check();
  await expect(left).toBeChecked();

  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, ...key) {
      if (this.transaction.db.name === 'chromaforge-content-collections' && this.name === 'library')
        throw new DOMException('Storage quota reached.', 'QuotaExceededError');
      return original.call(this, value, ...key);
    };
  });
  await left.click();
  await expect(sounds.getByRole('alert')).toHaveText('Storage quota reached.');
  await expect(left).toBeChecked();
  await expect(right).toBeChecked();
  await expect(otherPrism).toBeChecked();

  await fresh.reload();
  const reloaded = await browserPanel(fresh, 'demos');
  const persisted = await exportLibrary(fresh, reloaded, testInfo, 'after-rejected-edit.json');
  expect(persisted.find((g) => g.id === legacy.id)).toEqual(legacy);
  expect(persisted.find((g) => g.name === 'Night shift')?.members.sort()).toEqual(members);
});
