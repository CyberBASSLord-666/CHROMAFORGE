import { test, expect, type Page } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function wav(frequency: number, frames = 16000) {
  const rate = 16000,
    b = Buffer.alloc(44 + 2 * frames);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(2 * rate, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(2 * frames, 40);
  for (let i = 0; i < frames; i++)
    b.writeInt16LE(Math.round(22000 * Math.sin((2 * Math.PI * frequency * i) / rate)), 44 + 2 * i);
  return b;
}
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
async function open(p: Page) {
  await p.goto('./?workspace=legacy');
  await button(p, 'Sound design').click();
  await button(p, 'Build a sample instrument').click();
  const editor = p.getByRole('dialog', { name: 'Sample instrument editor' });
  await editor.getByText('Browse local samples', { exact: true }).click();
  return editor;
}
test('browses nested local WAVs before import and replaces shared mapped audio while retaining settings and undo', async ({
  page,
}) => {
  const base = await mkdtemp(join(tmpdir(), 'cf-sample-browser-'));
  const original = wav(220),
    alternate = wav(440);
  try {
    for (const [name, bytes] of [
      ['Soft', original],
      ['Firm', alternate],
    ] as const) {
      const dir = join(base, name);
      await mkdir(dir);
      await writeFile(join(dir, 'Glass_A3.wav'), bytes);
    }
    await writeFile(join(base, 'README.txt'), 'not a sample');
    const editor = await open(page);
    await editor.getByLabel('Sample browser folder').setInputFiles(base);
    const results = editor.getByLabel('Matching WAVs'),
      query = editor.getByLabel('Search samples');
    await expect(results.locator('option')).toHaveCount(2);
    await query.fill('soft glass');
    await expect(results.locator('option')).toHaveCount(1);
    await expect(results).toContainText('Soft/Glass_A3.wav');
    const preview = button(page, 'Preview selected WAV');
    await preview.focus();
    await preview.press('Enter');
    const player = editor.getByLabel('Local WAV preview');
    await expect
      .poll(() => player.evaluate((el: HTMLAudioElement) => el.currentTime))
      .toBeGreaterThan(0.025);
    await expect(button(page, 'Use instrument')).toBeDisabled();
    const url = await player.getAttribute('src');
    await button(page, 'Add selected as new zone').click();
    await expect(player).toHaveCount(0);
    expect(
      await page.evaluate(async (u) => {
        try {
          await fetch(u!);
          return true;
        } catch {
          return false;
        }
      }, url),
    ).toBe(false);
    await expect(editor.getByLabel('Root key')).toHaveValue('57');
    await editor.getByLabel('Trim start', { exact: true }).fill('25');
    await editor.getByLabel('Trim end', { exact: true }).fill('75');
    await editor.getByLabel('Zone level').fill('-6');
    await editor.getByLabel('Loop while held').check();
    await button(page, 'Duplicate zone').click();
    await editor.getByLabel('Lowest key').selectOption('64');
    await query.fill('firm');
    await expect(results).toContainText('Firm/Glass_A3.wav');
    await expect(
      editor.getByText('Replaces this take in 2 zones.', { exact: false }),
    ).toBeVisible();
    async function exported() {
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        button(page, 'Download instrument').click(),
      ]);
      return JSON.parse(await readFile((await file.path())!, 'utf8')).instrument;
    }
    const before = await exported();
    await button(page, 'Replace mapped recording').click();
    await expect(
      editor.getByText(
        'Replaced the mapped recording with Glass_A3.wav. Choose Use instrument to apply.',
        { exact: true },
      ),
    ).toBeVisible();
    const after = await exported();
    expect(after.zones).toEqual(before.zones);
    expect(after.samples[0].id).toEqual(before.samples[0].id);
    expect(Buffer.from(after.samples[0].pcm, 'base64')).toEqual(alternate.subarray(44));
    await button(page, 'Undo edit').click();
    expect(await exported()).toEqual(before);
  } finally {
    await rm(base, { force: true, recursive: true });
  }
});
test('mobile file selection provides keyboard search, alternate take import, invalid WAV recovery, and preview cleanup on collapse', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const editor = await open(page);
  const add = (name: string, bytes: Buffer) => ({ name, mimeType: 'audio/wav', buffer: bytes });
  await editor
    .getByLabel('Sample browser WAV files')
    .setInputFiles([
      add('Quiet_C4.wav', wav(260)),
      add('Hard_C4.wav', wav(420)),
      add('Broken.wav', Buffer.from('invalid')),
    ]);
  const query = editor.getByLabel('Search samples');
  await query.press('End');
  await query.pressSequentially('quiet');
  await button(page, 'Add selected as new zone').click();
  const zone = editor.getByLabel('Editing zone');
  await expect(zone.locator('option')).toHaveCount(1);
  await query.fill('missing');
  await expect(editor.getByText('No matching WAVs.', { exact: false })).toBeVisible();
  await query.fill('broken');
  await button(page, 'Replace mapped recording').click();
  await expect(editor.getByRole('alert')).toBeVisible();
  await expect(editor.getByLabel('Mapped recording to replace')).toContainText('Quiet_C4.wav');
  await query.fill('hard');
  await button(page, 'Add to zone as alternate').click();
  await expect(editor.getByRole('list', { name: 'Recordings in this zone' })).toContainText(
    'Hard_C4.wav',
  );
  await button(page, 'Preview selected WAV').click();
  const player = editor.getByLabel('Local WAV preview');
  await expect
    .poll(() => player.evaluate((el: HTMLAudioElement) => el.currentTime))
    .toBeGreaterThan(0.025);
  const source = await player.getAttribute('src');
  expect(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await editor.getByText('Browse local samples', { exact: true }).click();
  await expect(player).toHaveCount(0);
  expect(
    await page.evaluate(async (s) => {
      try {
        await fetch(s!);
        return true;
      } catch {
        return false;
      }
    }, source),
  ).toBe(false);
  await button(page, 'Use instrument').click();
  await expect(editor.getByText(/Instrument applied\./)).toBeVisible();
});
