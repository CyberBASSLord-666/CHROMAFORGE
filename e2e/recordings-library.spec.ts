import { expect, test, type Locator, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const receipt = (page: Page) =>
  page.getByRole('dialog', { name: 'Your WAV recording', exact: true });
const library = (page: Page) => page.getByRole('dialog', { name: 'Recordings', exact: true });
const close = (dialog: Locator) =>
  dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();

const storageTimeout = 30_000;

test.beforeEach(async ({ page }) => {
  // Restore the instrument after either its automatic export or a manually requested download.
  page.on('download', () => page.bringToFront());
});

async function expectStored(page: Page, started: number, operation: string) {
  await expect(receipt(page).getByText(/You can reopen this recording from Project/i)).toBeVisible({
    timeout: storageTimeout,
  });
  test.info().annotations.push({
    type: 'WAV persistence',
    description:
      operation + ' to saved receipt: ' + Math.round(performance.now() - started) + ' ms',
  });
}

async function downloaded(page: Page, action: Locator) {
  const [file] = await Promise.all([page.waitForEvent('download'), action.click()]);
  expect(await file.failure()).toBeNull();
  const bytes = await readFile((await file.path())!);
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
  let peak = 0;
  for (let i = 44; i + 1 < bytes.length; i += 2)
    peak = Math.max(peak, Math.abs(bytes.readInt16LE(i)));
  expect(peak).toBeGreaterThan(100);
  return { name: file.suggestedFilename(), hash: createHash('sha256').update(bytes).digest('hex') };
}

async function capture(page: Page, key: string) {
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Finish WAV', exact: true })).toBeVisible();
  await page.keyboard.down(key);
  try {
    await expect(page.locator('footer').getByText(/^1 voice(s)?$/)).toBeVisible();
    await page.waitForTimeout(350);
  } finally {
    await page.keyboard.up(key);
  }
  const finishing = performance.now();
  await page.getByRole('button', { name: 'Finish WAV', exact: true }).click();
  await expectStored(page, finishing, 'Finish WAV (' + key + ')');
  const file = await downloaded(
    page,
    receipt(page).getByRole('link', { name: 'Download WAV', exact: true }),
  );
  await close(receipt(page));
  return file;
}

async function openLibrary(page: Page) {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Project desk' })
    .getByRole('button', { name: 'Recordings', exact: true })
    .click();
  await expect(library(page)).toBeVisible();
}

test('two different live takes keep their exact WAVs after reload, search, rename and confirmed deletion', async ({
  page,
}) => {
  test.setTimeout(150_000);
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  const first = await capture(page, 'a');
  const second = await capture(page, 'g');
  expect(first.hash).not.toBe(second.hash);
  expect(first.name).not.toBe(second.name);

  await page.reload();
  await openLibrary(page);
  const shelf = library(page);
  const rows = shelf.getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText(second.name);
  const search = shelf.getByRole('searchbox', { name: 'Search recordings' });
  await search.fill('Live performance');
  await expect(rows).toHaveCount(2);
  await search.fill('Untitled session');
  await expect(rows).toHaveCount(2);
  await search.fill(first.name);
  await expect(rows).toHaveCount(1);
  await search.fill('');

  for (const take of [first, second]) {
    await shelf.getByRole('button', { name: 'Open ' + take.name, exact: true }).click();
    const player = receipt(page).getByLabel('WAV recording preview');
    await player.evaluate((audio: HTMLAudioElement) => audio.play());
    await expect
      .poll(() => player.evaluate((audio: HTMLAudioElement) => audio.currentTime))
      .toBeGreaterThan(0.025);
    const restored = await downloaded(
      page,
      receipt(page).getByRole('link', { name: 'Download WAV', exact: true }),
    );
    expect(restored).toEqual(take);
    await close(receipt(page));
  }
  await shelf.getByRole('button', { name: 'Rename ' + first.name, exact: true }).click();
  await shelf.getByRole('textbox', { name: 'Recording name' }).fill('First rehearsal');
  await shelf.getByRole('button', { name: 'Save name', exact: true }).click();
  await expect(
    shelf.getByRole('button', { name: 'Open First rehearsal.wav', exact: true }),
  ).toBeVisible();

  await page.reload();
  await openLibrary(page);
  await shelf.getByRole('button', { name: 'Delete ' + second.name, exact: true }).click();
  await shelf.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await shelf.getByRole('button', { name: 'Delete ' + second.name, exact: true }).click();
  await shelf.getByRole('button', { name: 'Delete recording', exact: true }).click();
  await expect(rows).toHaveCount(1);

  await page.reload();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Project desk' })
    .getByRole('button', { name: 'Last WAV', exact: true })
    .click();
  const renamedLink = receipt(page).getByRole('link', { name: 'Download WAV', exact: true });
  await expect(renamedLink).toHaveAttribute('download', 'First rehearsal.wav');
  const renamed = await downloaded(page, renamedLink);
  // WebKit's Linux download manager replaces spaces with underscores in suggested filenames.
  expect(renamed.name).toMatch(/^First[ _]rehearsal\.wav$/);
  expect(renamed.hash).toBe(first.hash);
});

test('a full browser store leaves the WAV downloadable and retries the same take on a small screen', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (
        this.name === 'exports' &&
        Array.isArray(key) &&
        key[0] === 'wav-file' &&
        sessionStorage.getItem('test-wav-quota') !== 'available'
      ) {
        throw new DOMException('Test quota exhausted', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  });
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Finish WAV', exact: true })).toBeVisible();
  await page.keyboard.down('d');
  try {
    await expect(page.locator('footer').getByText('1 voice', { exact: true })).toBeVisible();
    await page.waitForTimeout(350);
  } finally {
    await page.keyboard.up('d');
  }
  await page.getByRole('button', { name: 'Finish WAV', exact: true }).click();
  const dialog = receipt(page);
  await expect(dialog.getByText(/Browser storage is full/)).toBeVisible({
    timeout: storageTimeout,
  });
  const bounds = await dialog.boundingBox();
  expect(bounds!.width).toBeLessThanOrEqual(320);
  await close(dialog);
  await expect(dialog.getByRole('button', { name: 'Close anyway' })).toBeVisible();
  const original = await downloaded(
    page,
    dialog.getByRole('link', { name: 'Download WAV', exact: true }),
  );
  await page.evaluate(() => sessionStorage.setItem('test-wav-quota', 'available'));
  const retrying = performance.now();
  await dialog.getByRole('button', { name: 'Retry saving WAV', exact: true }).click();
  await expectStored(page, retrying, 'Retry saving WAV');
  await dialog.getByRole('button', { name: 'Browse recordings', exact: true }).click();
  await expect(library(page).getByRole('listitem')).toHaveCount(1);
  await library(page)
    .getByRole('button', { name: 'Open ' + original.name, exact: true })
    .click();
  expect(
    await downloaded(page, receipt(page).getByRole('link', { name: 'Download WAV', exact: true })),
  ).toEqual(original);
  await close(receipt(page));
  const shelf = library(page);
  const longName = 'StudioRehearsal'.repeat(7);
  await shelf.getByRole('button', { name: 'Rename ' + original.name, exact: true }).click();
  await shelf.getByRole('textbox', { name: 'Recording name' }).fill(longName);
  await shelf.getByRole('button', { name: 'Save name', exact: true }).click();
  await expect(shelf.getByRole('button', { name: 'Open ' + longName + '.wav' })).toBeVisible();
  expect(await shelf.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test('a named recording collection transfers its exact playable WAV to an empty browser', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  const take = await capture(page, 'd');
  await openLibrary(page);
  const shelf = library(page);
  await shelf.getByRole('button', { name: 'Collections for ' + take.name }).click();
  await shelf.getByLabel('New collection name').fill('Friday set');
  await shelf.getByRole('button', { name: 'Create and add item' }).click();
  await expect(shelf.getByRole('checkbox', { name: 'Friday set' })).toBeChecked();
  await shelf.getByRole('button', { name: 'Done with collections' }).click();
  await shelf.getByRole('button', { name: 'Rename ' + take.name, exact: true }).click();
  await shelf.getByLabel('Recording name').fill('Quiet bridge');
  await shelf.getByRole('button', { name: 'Save name' }).click();
  await expect(shelf.getByRole('status')).toHaveText('Renamed to Quiet bridge.wav.');
  await expect(shelf.getByRole('button', { name: 'Open Quiet bridge.wav', exact: true })).toBeVisible();
  await page.reload();
  await openLibrary(page);
  await shelf.getByLabel('Filter by collection').selectOption({ label: 'Friday set' });
  await shelf.getByRole('searchbox', { name: 'Search recordings' }).fill('bridge friday');
  const row = shelf.getByRole('listitem');
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('button', { name: 'Open Quiet bridge.wav' })).toBeVisible();
  expect(await shelf.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
  const [backup] = await Promise.all([
    page.waitForEvent('download'), row.getByRole('button', { name: 'Back up Quiet bridge.wav' }).click(),
  ]);
  expect(backup.suggestedFilename()).toMatch(/^Quiet[ _]bridge\.chromatake$/);
  const url = page.url();
  const path = test.info().outputPath('Quiet bridge.chromatake');
  await backup.saveAs(path);
  expect(await backup.failure()).toBeNull();
  // The destination needs only the downloaded file. Close the source profile and
  // release its renderer before starting the instrument on the second device.
  await page.context().close();
  const remote = await browser.newContext();
  try {
    const target = await remote.newPage();
    target.on('download', () => target.bringToFront());
    await target.goto(url);
    await openLibrary(target);
    const imported = library(target);
    await imported.getByText('Move a recording to another browser', { exact: true }).click();
    const picker = imported.getByLabel('Import recording backup');
    const tampered = Buffer.from(await readFile(path));
    tampered[tampered.length - 1] ^= 1;
    await picker.setInputFiles({ name: 'damaged.chromatake', mimeType: 'application/octet-stream', buffer: tampered });
    await expect(imported.getByRole('alert')).toContainText('checksum');
    await expect(imported.getByRole('listitem')).toHaveCount(0);
    await picker.setInputFiles(path);
    await expect(imported.getByText('Restored Quiet bridge.wav · 1 collection.')).toBeVisible();
    await picker.setInputFiles(path);
    await expect(imported.getByText('Found existing Quiet bridge.wav · 1 collection.')).toBeVisible();
    await target.reload();
    await openLibrary(target);
    await imported.getByLabel('Filter by collection').selectOption({ label: 'Friday set' });
    await expect(imported.getByRole('listitem')).toHaveCount(1);
    await imported.getByRole('button', { name: 'Open Quiet bridge.wav', exact: true }).click();
    const player = receipt(target).getByLabel('WAV recording preview');
    await player.evaluate((audio: HTMLAudioElement) => audio.play());
    await expect.poll(() => player.evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThan(.025);
    const link = receipt(target).getByRole('link', { name: 'Download WAV', exact: true });
    await expect(link).toHaveAttribute('download', 'Quiet bridge.wav');
    const wav = await downloaded(target, link);
    expect(wav.name).toMatch(/^Quiet[ _]bridge\.wav$/);
    expect(wav.hash).toBe(take.hash);
  } finally {
    await remote.close();
  }
});
