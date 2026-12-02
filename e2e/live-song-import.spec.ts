import { expect, test } from '@playwright/test';
import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { liveFixture } from '../tests/live-import-fixture';

test('Live Set and Clip intake uses Studio sound selection and exports a playable portable project', async ({
  page,
}) => {
  await page.goto('./?workspace=legacy');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Studio').click();
  await button('Import MIDI song').click();
  const modal = page.getByRole('dialog', { name: 'Import MIDI song' });
  const input = modal.getByLabel('MIDI song file', { exact: true });
  await input.setInputFiles({
    name: 'Audio.alc',
    mimeType: 'application/octet-stream',
    buffer: gzipSync(
      liveFixture(true).replaceAll('MidiTrack', 'AudioTrack').replaceAll('MidiClip', 'AudioClip'),
    ),
  });
  await expect(modal.getByRole('alert')).toContainText('source WAV');
  await input.setInputFiles({
    name: 'Pocket.alc',
    mimeType: 'application/octet-stream',
    buffer: gzipSync(liveFixture(true)),
  });
  await expect(modal.getByText('Paper Waltz', { exact: true })).toBeVisible();
  await input.setInputFiles({
    name: 'Paper Waltz.als',
    mimeType: 'application/octet-stream',
    buffer: gzipSync(liveFixture()),
  });
  await expect(modal.getByText('Glass & Paper', { exact: true })).toBeVisible();
  await modal.getByRole('button', { name: /Edit sound for Glass/ }).click();
  const select = modal.getByRole('combobox', { name: /Sound for Glass/ });
  await expect(select).toBeVisible();
  await select.selectOption({ index: 2 });
  await modal.getByRole('button', { name: 'Import selected tracks', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.getByRole('spinbutton', { name: 'Tempo in BPM' })).toHaveValue('96');
  await button('Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    desk.getByRole('button', { name: 'Export JSON', exact: true }).click(),
  ]);
  const project = JSON.parse((await readFile((await download.path())!)).toString('utf8'));
  expect(project.studio.tracks[0].name).toBe('Glass & Paper');
  expect(project.studio.locators).toEqual(
    expect.arrayContaining([expect.objectContaining({ beat: 3, name: 'Entry' })]),
  );
  expect(project.studio.conductor.endBeat).toBe(8);
});
