import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('compose a musical phrase, export its MIDI, then import a selected bar without losing the existing phrase on cancellation', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const source = page.locator('#clip-sources');
  await source.locator('summary').click();
  await source
    .getByRole('combobox', { name: 'Pattern', exact: true })
    .selectOption('Chord progression');
  await source.getByRole('button', { name: 'Prepare pattern' }).click();
  await expect(source).toContainText('4 bars · 120 BPM · 12 notes');
  await source.getByRole('button', { name: 'Load into looper' }).click();
  const loop = page.getByRole('region', { name: 'Phrase looper' });
  const [saved] = await Promise.all([
    page.waitForEvent('download'),
    loop.getByRole('button', { name: 'Export MIDI' }).click(),
  ]);
  await source.getByRole('button', { name: 'Import MIDI', exact: true }).click();
  await source.getByLabel('MIDI file').setInputFiles({
    name: 'my-take.mid',
    mimeType: 'audio/midi',
    buffer: await readFile((await saved.path())!),
  });
  await source.getByLabel('Starting bar').fill('2');
  await source.getByRole('combobox', { name: 'Import length', exact: true }).selectOption('1');
  await source.getByRole('button', { name: 'Prepare MIDI clip' }).click();
  await expect(source).toContainText('1 bar · 120 BPM · 3 notes');
  await source.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(loop.getByLabel('Loop length')).toHaveValue('4');
  await source.getByRole('button', { name: 'Prepare MIDI clip' }).click();
  await source.getByRole('button', { name: 'Replace current phrase' }).click();
  await expect(loop.getByLabel('Loop length')).toHaveValue('1');
});
