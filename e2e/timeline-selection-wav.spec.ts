import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';

test('save a warped waveform selection as its exact stereo source frames and keep the complete take', async ({
  page,
}, testInfo) => {
  const rate = 32000,
    frames = 32003,
    stride = 6;
  const source = Buffer.alloc(44 + frames * stride);
  source.write('RIFF');
  source.writeUInt32LE(source.length - 8, 4);
  source.write('WAVEfmt ', 8);
  source.writeUInt32LE(16, 16);
  source.writeUInt16LE(1, 20);
  source.writeUInt16LE(2, 22);
  source.writeUInt32LE(rate, 24);
  source.writeUInt32LE(rate * stride, 28);
  source.writeUInt16LE(stride, 32);
  source.writeUInt16LE(24, 34);
  source.write('data', 36);
  source.writeUInt32LE(frames * stride, 40);
  for (let f = 0; f < frames; f++) {
    source.writeIntLE(((f * 37) % 100000) - 50000, 44 + f * stride, 3);
    source.writeIntLE(70000 - ((f * 193) % 200000), 47 + f * stride, 3);
  }
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  const editor = page.getByRole('region', { name: 'Timeline editor' });
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  const field = (name: string) => editor.getByLabel(name, { exact: true });
  await page
    .getByLabel('Import timeline audio file')
    .setInputFiles({ name: 'Odd stereo.wav', mimeType: 'audio/wav', buffer: source });
  await expect(button('Select range on take Odd stereo.wav')).toBeVisible();
  await editor.locator('summary').filter({ hasText: 'Warp markers' }).click();
  for (const [i, [beat, seconds]] of [
    [0.25, 17.25 / rate],
    [1, 9011.4 / rate],
  ].entries()) {
    if (i) await button('New warp marker').click();
    await field('Take-relative beat').fill(String(beat));
    await field('Source seconds').fill(String(seconds));
    await button('Add warp marker').click();
    await expect(field('Warp marker').locator('option:checked')).toContainText('Beat ' + beat);
  }
  await editor.locator('summary').filter({ hasText: 'Session & track settings' }).click();
  await button('Mute track').click();
  await expect(button('Mute track')).toHaveAttribute('aria-pressed', 'true');
  await field('Range start beat').fill('1.2');
  await field('Range end beat').fill('1');
  const save = button('Save selection as new WAV');
  await save.click();
  await expect(page.getByText(/Choose a range inside the selected take/)).toBeVisible();
  await field('Range start beat').fill('0.25');
  // Hold an ordinary database transaction until the first read is pending. Changing
  // the selection must abandon its download and enable the new selection immediately.
  let cropDownloads = 0;
  page.on('download', () => {
    cropDownloads++;
  });
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('chromaforge-timeline', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    let held = true;
    const tx = db.transaction('audio', 'readwrite'),
      store = tx.objectStore('audio');
    (window as Window & { releaseCropRead?: () => void }).releaseCropRead = () => {
      held = false;
    };
    const keep = () => {
      const request = store.get('hold-selection-test');
      request.onsuccess = () => {
        if (held) keep();
      };
    };
    keep();
    tx.oncomplete = () => db.close();
  });
  await save.click();
  await expect(button('Preparing selection…')).toBeDisabled();
  await field('Range start beat').fill('0.3');
  await expect(save).toBeEnabled();
  await page.evaluate(() => (window as Window & { releaseCropRead: () => void }).releaseCropRead());
  await field('Range start beat').fill('0.25');
  await save.focus();
  const [copy] = await Promise.all([page.waitForEvent('download'), save.press('Enter')]);
  expect(copy.suggestedFilename()).toBe('Odd-stereo-frames-17-9011.wav');
  expect(cropDownloads).toBe(1);
  const bytes = await readFile((await copy.path())!);
  expect(bytes.readUInt32LE(24)).toBe(rate);
  expect(bytes.readUInt16LE(22)).toBe(2);
  expect(bytes.readUInt16LE(34)).toBe(24);
  expect(bytes.readUInt32LE(40)).toBe((9011 - 17) * stride);
  expect(bytes.subarray(44).equals(source.subarray(44 + 17 * stride, 44 + 9011 * stride))).toBe(
    true,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [bundle] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export project bundle' }).click(),
  ]);
  const members = unzipSync(await readFile((await bundle.path())!));
  const full = Object.entries(members).filter(([name]) => name.endsWith('.wav'));
  expect(full).toHaveLength(1);
  expect(Buffer.from(full[0][1]).equals(source)).toBe(true);
  const file = testInfo.outputPath(copy.suggestedFilename());
  await copy.saveAs(file);
  await testInfo.attach('Raw stereo selection', { path: file, contentType: 'audio/wav' });
});
