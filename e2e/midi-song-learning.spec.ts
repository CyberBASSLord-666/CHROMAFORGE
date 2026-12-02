import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { readMidi } from '../src/composer/midiImport';

test('learn to import the example, play its arrangement, revise a note and export the editable song', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Learn', exact: true }).click();
  const library = page.getByRole('dialog', { name: 'Learn CHROMAFORGE' });
  await library.getByRole('button', { name: 'Start lesson: Make a MIDI song your own' }).click();
  const coach = page.getByRole('region', { name: 'Lesson coach' });
  await coach.getByRole('button', { name: 'Show MIDI song importer' }).click();
  const importer = page.getByRole('dialog', { name: 'Import MIDI song' });
  const hint = importer.getByRole('complementary', { name: 'Current lesson step' });
  await expect(hint).toContainText('Preview the parts');
  await importer.getByText('Supported MIDI files and example', { exact: true }).click();
  const [example] = await Promise.all([
    page.waitForEvent('download'),
    importer.getByRole('link', { name: 'Download example MIDI' }).click(),
  ]);
  const source = readMidi(await readFile((await example.path())!));
  expect(source.parts.map((part) => part.name)).toEqual([
    'Pocket Saw',
    'Nightline Strings',
    'Afterhours Choir',
    'Pavement Bass',
    'Switchboard Drums',
  ]);
  expect(source.beats).toBe(96);
  expect(source.tempos[0].bpm).toBeCloseTo(116, 2);
  await importer.getByRole('button', { name: 'Try example song' }).click();
  await expect(hint).toContainText('Bring the song into Studio');
  await importer.getByRole('button', { name: 'Import selected tracks' }).click();
  await expect(coach.getByRole('heading', { name: 'Hear the arrangement' })).toBeVisible();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await studio.getByRole('button', { name: 'Play arrangement', exact: true }).click();
  await expect(coach.getByRole('heading', { name: 'Change a note and keep it' })).toBeVisible();
  await studio.getByRole('button', { name: 'Stop studio', exact: true }).click();
  await coach.getByRole('button', { name: 'Show Session' }).click();
  await studio
    .getByRole('button', { name: /^Edit Pocket Saw in / })
    .first()
    .click();
  await studio.getByRole('button', { name: 'Edit in piano roll' }).click();
  const editor = page.locator('.phrase-editor');
  await editor.getByRole('button', { name: 'Next note', exact: true }).click();
  await editor.getByLabel('Velocity · MIDI').fill('85');
  await editor.getByRole('button', { name: 'Apply note' }).click();
  await page.getByRole('button', { name: 'Save notes back to Studio' }).click();
  await coach.getByRole('button', { name: 'Show Export song' }).click();
  const output = page.locator('.studio-exports');
  await output.getByLabel('File to export').selectOption('midi');
  const [result] = await Promise.all([
    page.waitForEvent('download'),
    output.getByRole('button', { name: 'Export arrangement MIDI' }).click(),
  ]);
  const song = readMidi(await readFile((await result.path())!));
  expect(
    song.parts.some(
      (part) =>
        part.name.includes('Pocket Saw') &&
        part.messages.some((message) => message.kind === 9 && message.b === 85),
    ),
  ).toBe(true);
  await expect(coach).toContainText('5 of 5 steps practiced.');
});
