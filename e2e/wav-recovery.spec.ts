import {
  expect,
  test,
  type Download,
  type FrameLocator,
  type Locator,
  type Page,
} from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const receiptIn = (surface: Page | FrameLocator) =>
  surface.getByRole('dialog', { name: 'Your WAV recording', exact: true });

async function playIntoRecorder(page: Page, surface: Page | FrameLocator) {
  await surface.getByRole('button', { name: 'Start audio', exact: true }).click();
  await surface.getByRole('button', { name: 'Record WAV', exact: true }).click();
  const finish = surface.getByRole('button', { name: 'Finish WAV', exact: true });
  await expect(finish).toBeVisible();
  for (const key of ['a', 'd', 'g']) await page.keyboard.down(key);
  try {
    await expect(surface.locator('footer').getByText('3 voices', { exact: true })).toBeVisible();
    // Sound a measurable chord across multiple real Web Audio rendering quanta.
    await page.waitForTimeout(350);
  } finally {
    for (const key of ['a', 'd', 'g']) await page.keyboard.up(key);
  }
  return finish;
}

async function downloadFrom(page: Page, element: Locator): Promise<Download> {
  const [download] = await Promise.all([page.waitForEvent('download'), element.click()]);
  return download;
}

async function wavEvidence(download: Download) {
  expect(await download.failure()).toBeNull();
  expect(download.suggestedFilename()).toMatch(/\.wav$/i);
  const path = await download.path();
  if (!path) throw Error('The browser did not write the recording.');
  const bytes = await readFile(path);
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.toString('ascii', 8, 12)).toBe('WAVE');
  expect(bytes.readUInt16LE(20)).toBe(1);
  expect(bytes.readUInt16LE(22)).toBe(2);
  expect(bytes.readUInt16LE(34)).toBe(16);
  expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
  let energy = 0;
  for (let i = 44; i + 1 < bytes.length; i += 2) energy += bytes.readInt16LE(i) ** 2;
  expect(Math.sqrt(energy / ((bytes.length - 44) / 2))).toBeGreaterThan(50);
  return { name: download.suggestedFilename(), hash: digest(bytes) };
}

async function previewEvidence(receipt: Locator) {
  await expect(receipt).toBeVisible();
  const audio = receipt.getByLabel('WAV recording preview', { exact: true });
  await expect(audio).toHaveAttribute('controls', '');
  await expect(audio).toBeVisible();
  const retry = receipt.getByRole('link', { name: 'Download WAV', exact: true });
  await expect(retry).toBeVisible();
  const name = await retry.getAttribute('download');
  expect(name).toMatch(/\.wav$/i);
  const hash = await audio.evaluate(async (player: HTMLAudioElement) => {
    const file = await fetch(player.currentSrc || player.src);
    if (!file.ok) throw Error('The preview cannot read the saved audio.');
    const data = await file.arrayBuffer();
    const result = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(result), (n) => n.toString(16).padStart(2, '0')).join('');
  });
  await audio.evaluate((player: HTMLAudioElement) => player.play());
  await expect
    .poll(() => audio.evaluate((player: HTMLAudioElement) => player.currentTime))
    .toBeGreaterThan(0.025);
  await audio.evaluate((player: HTMLAudioElement) => player.pause());
  return { name, hash };
}

test('a completed chord downloads automatically, previews and downloads again, and reopens unchanged after refresh', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const finish = await playIntoRecorder(page, page);
  const first = await wavEvidence(await downloadFrom(page, finish));
  const receipt = receiptIn(page);
  expect(await previewEvidence(receipt)).toEqual(first);
  expect(
    await wavEvidence(
      await downloadFrom(page, receipt.getByRole('link', { name: 'Download WAV', exact: true })),
    ),
  ).toEqual(first);
  await receipt.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(receipt).toBeHidden();
  await page.reload();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Project desk' })
    .getByRole('button', { name: 'Last WAV', exact: true })
    .click();
  expect(await previewEvidence(receiptIn(page))).toEqual(first);
  expect(
    await wavEvidence(
      await downloadFrom(
        page,
        receiptIn(page).getByRole('link', { name: 'Download WAV', exact: true }),
      ),
    ),
  ).toEqual(first);
});

test('a same-origin sandbox without download permission retains a playable WAV and the standalone tab can retrieve its original bytes', async ({
  page,
  baseURL,
}) => {
  const app = new URL('./?workspace=legacy', baseURL).href;
  await page.route('**/wav-recovery-embed', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body:
        '<!doctype html><title>Restricted preview</title><iframe title="Restricted instrument" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" allow="autoplay" style="position:fixed;inset:0;width:100%;height:100%;border:0" src="' +
        app +
        '"></iframe>',
    }),
  );
  await page.goto(new URL('wav-recovery-embed', app).href);
  const surface = page.frameLocator('iframe');
  const blockedDownloads: string[] = [];
  page.on('download', (d) => blockedDownloads.push(d.suggestedFilename()));
  await (await playIntoRecorder(page, surface)).click();
  const preview = await previewEvidence(receiptIn(surface));
  expect(blockedDownloads).toEqual([]);
  const [newTab] = await Promise.all([
    page.waitForEvent('popup'),
    receiptIn(surface)
      .getByRole('link', { name: 'Open CHROMAFORGE in a new tab', exact: true })
      .click(),
  ]);
  await expect(receiptIn(surface)).toBeVisible();
  await newTab.getByRole('button', { name: 'Project', exact: true }).click();
  await newTab
    .getByRole('dialog', { name: 'Project desk' })
    .getByRole('button', { name: 'Last WAV', exact: true })
    .click();
  const standalone = receiptIn(newTab);
  expect(await previewEvidence(standalone)).toEqual(preview);
  expect(
    await wavEvidence(
      await downloadFrom(
        newTab,
        standalone.getByRole('link', { name: 'Download WAV', exact: true }),
      ),
    ),
  ).toEqual(preview);
  await newTab.close();
});
