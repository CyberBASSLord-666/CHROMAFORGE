import { dismissWavReceipt } from './wav-receipt';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';

async function downloadBytes(page: Page, button: Locator) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  return { name: file.suggestedFilename(), data: await readFile((await file.path())!) };
}
function inspect(bytes: Buffer) {
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.readUInt32LE(24)).toBe(44100);
  const format = bytes.readUInt16LE(20),
    width = bytes.readUInt16LE(34) / 8;
  let offset = 12;
  while (offset < bytes.length && bytes.toString('ascii', offset, offset + 4) !== 'data')
    offset += 8 + bytes.readUInt32LE(offset + 4) + (bytes.readUInt32LE(offset + 4) % 2);
  const size = bytes.readUInt32LE(offset + 4);
  let peak = 0;
  for (let i = offset + 8; i < offset + 8 + size; i += width * 16) {
    const x = format === 3 ? bytes.readFloatLE(i) : bytes.readInt16LE(i) / 32768;
    if (!Number.isFinite(x)) throw Error('Non-finite rendered sample');
    peak = Math.max(peak, Math.abs(x));
  }
  return { frames: size / (2 * width), peak, format };
}
test('render a finished arrangement, aligned individual track stems and editable MIDI without starting live audio', async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Load demo', exact: true }).click();
  const tempo = page.getByRole('spinbutton', { name: 'Tempo in BPM' });
  await tempo.fill('240');
  await tempo.press('Enter');
  const exports = page.locator('.studio-exports');
  await exports.locator('summary').click();
  await exports.getByLabel('Effects tail').selectOption('0');
  const mix = await downloadBytes(
    page,
    exports.getByRole('button', { name: 'Render WAV', exact: true }),
  );
  await dismissWavReceipt(page, mix.name);
  const master = inspect(mix.data);
  expect(master.format).toBe(1);
  expect(master.peak).toBeGreaterThan(0.01);
  await exports.getByLabel('File to export').selectOption('stems');
  const set = await downloadBytes(
    page,
    exports.getByRole('button', { name: 'Render stems', exact: true }),
  );
  const audioFiles = Object.values(unzipSync(set.data));
  expect(audioFiles).toHaveLength(3);
  for (const bytes of audioFiles) {
    const stem = inspect(Buffer.from(bytes));
    expect(stem.frames).toBe(master.frames);
    expect(stem.peak).toBeGreaterThan(0.005);
    expect(stem.format).toBe(3);
  }
  await exports.getByLabel('File to export').selectOption('midi');
  const song = await downloadBytes(
    page,
    exports.getByRole('button', { name: 'Export arrangement MIDI' }),
  );
  expect(song.name).toMatch(/arrangement\.mid$/);
  expect(song.data.toString('ascii', 0, 4)).toBe('MThd');
  expect(song.data.readUInt16BE(10)).toBeGreaterThan(3);
  await expect(page.getByRole('button', { name: 'Start audio', exact: true })).toBeVisible();
});
