import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { SAMPLE_PACKS } from '../src/model/samplePacks';

for (const pack of SAMPLE_PACKS) {
  test('loads, auditions, downloads and reopens ' + pack.name + ' without refetching its recordings', async ({ page }) => {
    const fetched: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/sample-packs/')) fetched.push(request.url());
    });
    await page.goto('./?workspace=legacy');
    await page.getByRole('button', { name: 'Sound design', exact: true }).click();
    await page.getByRole('button', { name: 'Build a sample instrument', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Sample instrument editor' });
    const packs = editor.getByRole('region', { name: 'Sample packs' });
    await packs.getByRole('combobox').selectOption(pack.id);
    await expect(packs.getByRole('combobox').getByRole('option')).toHaveCount(SAMPLE_PACKS.length);
    await expect(packs).toContainText(pack.license);
    await expect(packs).toContainText(pack.credit);
    expect(fetched).toEqual([]);
    await packs.getByRole('button', { name: 'Load sample pack' }).click();
    await expect(editor.getByLabel('Instrument name')).toHaveValue(pack.name);
    await editor.getByRole('button', { name: 'Listen to mapped note' }).click();
    await expect(editor.getByRole('status').filter({ hasText: /Auditioned/ })).toBeVisible();
    const received = page.waitForEvent('download');
    await packs.getByRole('link', { name: 'Download sample pack ZIP' }).click();
    const downloaded = await received;
    expect(downloaded.suggestedFilename()).toBe(pack.file.split('/').at(-1));
    const data = await readFile((await downloaded.path())!);
    expect(data.subarray(0, 4)).toEqual(Buffer.from([80, 75, 3, 4]));
    await page.route('**/sample-packs/**', (route) => route.abort());
    await editor.getByLabel('Instrument name').fill('Prior draft');
    await packs.getByRole('button', { name: 'Load sample pack' }).click();
    await expect(editor.getByRole('alert')).toContainText('Could not download ' + pack.name);
    await expect(editor.getByLabel('Instrument name')).toHaveValue('Prior draft');
    await packs.getByLabel('Local sample pack ZIP').setInputFiles({
      name: 'offline.zip', mimeType: 'application/zip', buffer: data,
    });
    await expect(editor.getByRole('status').filter({ hasText: /Choose Listen to mapped note/ })).toBeVisible();
    await editor.getByRole('button', { name: 'Use instrument' }).click();
    await expect(editor.getByRole('status').filter({ hasText: /Instrument applied/ })).toBeVisible();
    await editor.getByRole('button', { name: 'Close dialog' }).click();
    await expect(page.getByText('Recordings ready to play', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Performance', exact: true }).click();
    await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
    await page.keyboard.down('a'); // C3, also mapped to a tom in the acoustic kit.
    await expect(page.getByTestId('synth-voice-count')).toHaveText('1 voice');
    await page.waitForTimeout(400);
    await page.keyboard.up('a');
    const recording = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Finish WAV', exact: true }).click();
    const take = await recording;
    expect(take.suggestedFilename()).toMatch(/\.wav$/i);
    const pcm = await readFile((await take.path())!);
    expect(pcm.toString('ascii', 8, 12)).toBe('WAVE');
    expect(pcm.readUInt16LE(20)).toBe(1);
    expect(pcm.readUInt16LE(34)).toBe(16);
    let peak = 0;
    for (let i = 44; i + 1 < pcm.length; i += 2)
      peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
    expect(peak, pack.name + ' recorded PCM peak').toBeGreaterThan(200);
  });
}
