import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { encodeWav } from '../src/audio/wav';
import { unzipSync, strFromU8 } from 'fflate';

test('score to a local picture, seek a frame, play the audio clock and relink from a portable project', async ({
  page,
  browser,
}) => {
  const src = await readFile('e2e/fixtures/reference-cue.webm');
  const picture = { name: 'Reference.webm', mimeType: 'video/webm', buffer: src };
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  const ref = page.locator('.picture-reference');
  await ref.locator('summary').click();
  await ref.getByLabel('Choose reference video').setInputFiles(picture);
  await expect(ref.getByText('Reference ready.', { exact: false })).toBeVisible();
  const audio = await encodeWav(
    [new Int16Array(16000 * 2 * 2).fill(120).buffer],
    16000,
  ).arrayBuffer();
  await page
    .getByLabel('Import timeline audio file')
    .setInputFiles({ name: 'Score.wav', mimeType: 'audio/wav', buffer: Buffer.from(audio) });
  await expect(page.getByRole('button', { name: 'Play timeline', exact: true })).toBeEnabled();
  await ref.getByLabel('Go to frame').fill('12');
  await ref.getByRole('button', { name: 'Seek picture' }).click();
  await expect
    .poll(() => ref.locator('video').evaluate((v) => (v as HTMLVideoElement).currentTime))
    .toBeCloseTo(0.5, 2);
  await ref.getByRole('button', { name: 'Next frame' }).click();
  await expect
    .poll(() => ref.locator('video').evaluate((v) => (v as HTMLVideoElement).currentTime))
    .toBeCloseTo(13 / 24, 2);
  await page.getByRole('button', { name: 'Play timeline', exact: true }).click();
  await expect
    .poll(() => ref.locator('video').evaluate((v) => (v as HTMLVideoElement).currentTime))
    .toBeGreaterThan(0.85);
  await page.getByRole('button', { name: 'Pause timeline', exact: true }).click();
  const media = await ref
    .locator('video')
    .evaluate((v) => ({
      muted: (v as HTMLVideoElement).muted,
      time: (v as HTMLVideoElement).currentTime,
    }));
  expect(media.muted).toBe(true);
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: /Export JSON/ }).click();
  const portable = await readFile((await (await downloaded).path())!);
  const project = JSON.parse(
    strFromU8(
      unzipSync(Buffer.from(JSON.parse(portable.toString()).archive, 'base64'))['project.json'],
    ),
  );
  expect(project.timeline.picture).toMatchObject({
    name: 'Reference.webm',
    bytes: src.length,
    fps: 24,
  });
  expect(project.version).toBe(11);
  const fresh = await browser.newPage({
    baseURL: page.url(),
    viewport: { width: 360, height: 800 },
  });
  try {
    await fresh.goto('/?workspace=legacy');
    await fresh.getByRole('button', { name: 'Project', exact: true }).click();
    await fresh
      .getByLabel('Import project JSON')
      .setInputFiles({ name: 'scored.json', mimeType: 'application/json', buffer: portable });
    await expect(fresh.getByRole('dialog', { name: 'Project desk' })).toHaveCount(0);
    await fresh.getByRole('button', { name: 'Timeline', exact: true }).click();
    const restored = fresh.locator('.picture-reference');
    await restored.locator('summary').click();
    await expect(restored.getByText(/Choose the original video to relink/)).toBeVisible();
    await restored
      .getByLabel('Relink original video')
      .setInputFiles({ ...picture, buffer: Buffer.concat([src, Buffer.from([0])]) });
    await expect(restored.getByText(/differs from the saved reference/)).toBeVisible();
    await restored.getByLabel('Relink original video').setInputFiles(picture);
    await expect(restored.locator('video')).toBeVisible();
    expect(await restored.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  } finally {
    await fresh.close();
  }
});
