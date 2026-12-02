import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';

test('reverse just the selected passage into a take copy, retrieve its samples and undo', async ({
  page,
}) => {
  const rate = 16000,
    count = rate * 2;
  const source = Buffer.alloc(44 + count * 4);
  source.write('RIFF');
  source.writeUInt32LE(source.length - 8, 4);
  source.write('WAVEfmt ', 8);
  source.writeUInt32LE(16, 16);
  source.writeUInt16LE(1, 20);
  source.writeUInt16LE(2, 22);
  source.writeUInt32LE(rate, 24);
  source.writeUInt32LE(rate * 4, 28);
  source.writeUInt16LE(4, 32);
  source.writeUInt16LE(16, 34);
  source.write('data', 36);
  source.writeUInt32LE(count * 4, 40);
  for (let i = 0; i < count; i++) {
    source.writeInt16LE(((i * 31) % 24001) - 12000, 44 + i * 4);
    source.writeInt16LE(((i * 41) % 22001) - 11000, 46 + i * 4);
  }
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await page
    .getByLabel('Import timeline audio file')
    .setInputFiles({ name: 'Phrase.wav', mimeType: 'audio/wav', buffer: source });
  const lane = page.getByLabel('Take lane', { exact: true });
  await expect(lane.locator('option')).toHaveCount(1);
  await page.getByLabel('Range start beat', { exact: true }).fill('0.5');
  await page.getByLabel('Range end beat', { exact: true }).fill('1.5');
  const selection = page.getByRole('button', { name: 'Save selection as new WAV', exact: true });
  const readSelection = async () => {
    const [d] = await Promise.all([page.waitForEvent('download'), selection.click()]);
    return readFile((await d.path())!);
  };
  const before = await readSelection();
  await page.locator('summary').filter({ hasText: 'Process selected audio' }).click();
  await page.getByLabel('Audio process', { exact: true }).selectOption('reverse');
  await page.getByRole('button', { name: 'Apply to a copy', exact: true }).click();
  await expect(lane.locator('option')).toHaveCount(2);
  await expect(lane.locator('option:checked')).toContainText('Reverse');
  const after = await readSelection();
  expect(after.length).toBe(before.length);
  for (let i = 44; i < after.length; i += 4) {
    if (after.readInt32LE(i) !== before.readInt32LE(before.length - 4 - (i - 44)))
      throw Error('Stereo frame mismatch at ' + i);
  }
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [bundle] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export project bundle' }).click(),
  ]);
  const wavs = Object.entries(unzipSync(await readFile((await bundle.path())!)))
    .filter(([p]) => p.endsWith('.wav'))
    .map(([, b]) => Buffer.from(b));
  expect(wavs.length).toBe(2);
  expect(wavs.some((w) => w.equals(source))).toBe(true);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Undo timeline edit$/i }).click();
  await expect(lane.locator('option')).toHaveCount(1);
  expect((await readSelection()).equals(before)).toBe(true);
});
