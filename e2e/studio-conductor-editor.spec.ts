import { expect, test } from '@playwright/test';
import { Track, finishMidi, tickAt } from '../src/loop/smf';

test('edit tempo and meter, undo, save the song and restore both maps', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  const conductor = studio.getByRole('region', { name: 'Studio conductor' });
  const btn = (name: string) => conductor.getByRole('button', { name, exact: true });
  const tempoRow = conductor.getByRole('button', { name: /107.5 BPM/ });
  await studio.getByRole('button', { name: 'Arrange', exact: true }).click();
  await studio.getByRole('button', { name: 'Add to arrangement', exact: true }).click();
  await page.getByRole('button', { name: 'Learn', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Learn CHROMAFORGE' })
    .getByRole('button', { name: 'Start lesson: Set the song’s tempo and meter' })
    .click();
  const coach = page.getByRole('region', { name: 'Lesson coach' });
  await coach.getByRole('button', { name: 'Show Arrange' }).click();
  await btn('New tempo marker').click();
  await expect(conductor.getByLabel('Quarter-note position')).toBeFocused();
  await conductor.getByLabel('Quarter-note position').fill('3.5');
  await conductor.getByLabel('Tempo (BPM)').fill('107.5');
  await btn('Add tempo marker').click();
  await expect(tempoRow).toContainText('Bar 1 · beat 4.5');
  await btn('Meter markers').click();
  await btn('New meter marker').click();
  await conductor.getByLabel('Quarter-note position').fill('3.5');
  await conductor.getByLabel('Beats per bar').fill('3');
  await conductor.getByLabel('Beat unit').selectOption('8');
  await btn('Add meter marker').click();
  const meterRow = conductor.getByRole('button', { name: /Bar 2 · beat 1.*3\/8/ });
  await expect(meterRow).toBeVisible();
  await expect(coach).toContainText('2 of 2 steps practiced.');
  // A subsequent direct focus change (including an assistive technology
  // gesture) must survive the next paint without a delayed marker callback
  // moving the caret to the quarter-note field.
  const keptEditFocus = await meterRow.evaluate(async row => {
    row.click();
    await Promise.resolve();
    const input = row.closest('section')!.querySelector<HTMLInputElement>('input[name=numerator]')!;
    input.focus();
    await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    return document.activeElement === input;
  });
  expect(keptEditFocus).toBe(true);
  await conductor.getByLabel('Beats per bar').fill('5');
  await btn('Apply meter marker').click();
  await expect(conductor.getByRole('button', { name: /5\/8/ })).toBeVisible();
  await studio.getByRole('button', { name: 'Undo Studio edit' }).click();
  await expect(meterRow).toBeVisible();
  await btn('Reset conductor').click();
  await btn('Keep markers').click();
  await expect(meterRow).toBeVisible();
  await btn('Reset conductor').click();
  await btn('Confirm reset').click();
  await expect(meterRow).toHaveCount(0);
  await studio.getByRole('button', { name: 'Undo Studio edit' }).click();
  await expect(meterRow).toBeVisible();
  await btn('Tempo markers').click();
  await expect(tempoRow).toContainText('Bar 2 · beat 1');
  expect(await conductor.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Odd-meter afterglow');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /Odd-meter afterglow/ })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await studio.getByRole('button', { name: 'Arrange', exact: true }).click();
  await expect(tempoRow).toContainText('Bar 2 · beat 1');
  await btn('Meter markers').click();
  await expect(meterRow).toBeVisible();
  await meterRow.click();
  await btn('Remove meter marker').click();
  await expect(meterRow).toHaveCount(0);
  await btn('Tempo markers').click();
  await expect(tempoRow).toContainText('Bar 1 · beat 4.5');
});

test('an unsupported source tempo defaults to fixed project BPM while preserving its 3/8 meter', async ({
  page,
}) => {
  const conductorTrack = new Track();
  conductorTrack.meta(0, 0x51, [0, 0xc3, 0x50]); // 50,000 µs = 1,200 BPM.
  conductorTrack.meta(0, 0x58, [3, 3, 12, 8]);
  const notes = new Track();
  notes.event(0, [0x90, 64, 102]);
  notes.event(tickAt(1), [0x80, 64, 0]);
  const end = tickAt(3);
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await studio.getByRole('button', { name: 'Import MIDI song' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import MIDI song' });
  await dialog.getByLabel('MIDI song file').setInputFiles({
    name: 'meter-and-tempo.mid',
    mimeType: 'audio/midi',
    buffer: Buffer.from(finishMidi([conductorTrack.finish(end), notes.finish(end)])),
  });
  const tempo = dialog.getByLabel('Import tempo');
  await expect(tempo).toHaveValue('current');
  await expect(tempo.locator('option[value="source"]')).toBeDisabled();
  await expect(dialog).toContainText('outside 10–1,000 BPM');
  await expect(dialog).toContainText('2 bars');
  await expect(dialog).toContainText('3/8 opening meter');
  await dialog.getByRole('button', { name: 'Import selected tracks' }).click();
  const conductor = studio.getByRole('region', { name: 'Studio conductor' });
  await expect(conductor).toContainText('Project tempo');
  await conductor.getByRole('button', { name: 'Meter markers' }).click();
  await expect(conductor.getByRole('button', { name: /Bar 1 · beat 1.*3\/8/ })).toBeVisible();
});
