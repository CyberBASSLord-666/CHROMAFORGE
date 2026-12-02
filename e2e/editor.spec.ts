import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { parseProject } from '../src/model';
import { collectNotes, pointsFor } from '../src/editor/sequence';

test('compose, drag and resize a phrase, edit automation, undo and hear the exported project notes', async ({
  page,
}) => {
  await page.goto('./?workspace=legacy');
  const editor = page.locator('.phrase-editor');
  await editor.locator('summary').click();
  await editor.getByRole('button', { name: 'Add note', exact: true }).click();
  const pitch = editor.getByLabel('Pitch · MIDI'),
    start = editor.getByLabel('Start · beats'),
    length = editor.getByLabel('Length · beats');
  await pitch.fill('60');
  await start.fill('0.37');
  await length.fill('1');
  await editor.getByLabel('Velocity · MIDI').fill('100');
  await editor.getByRole('button', { name: 'Apply note' }).click();
  await editor.getByRole('button', { name: 'Quantize to grid' }).click();
  await expect(start).toHaveValue('0.25');
  await editor.getByRole('button', { name: 'Transpose up one semitone' }).click();
  await expect(pitch).toHaveValue('61');
  const grid = editor.getByRole('img', { name: 'Editable piano roll' });
  await grid.scrollIntoViewIfNeeded();
  const rect = (await grid.boundingBox())!;
  const x = (beat: number) => rect.x + 43 + (beat / 8) * (rect.width - 43),
    y = (n: number) => rect.y + 19 + ((54 + 15 - n + 0.5) / 16) * (rect.height - 19);
  await page.mouse.move(x(0.5), y(61));
  await page.mouse.down();
  await page.mouse.move(x(1), y(62), { steps: 6 });
  await page.mouse.up();
  await expect(pitch).toHaveValue('62');
  await expect(start).toHaveValue('0.75');
  await page.mouse.move(x(1.75) - 2, y(62));
  await page.mouse.down();
  await page.mouse.move(x(2.25) - 2, y(62), { steps: 6 });
  await page.mouse.up();
  await expect(length).toHaveValue('1.5');
  await editor.getByRole('button', { name: 'Duplicate note' }).click();
  await expect(editor.getByText('Note 2 / 2')).toBeVisible();
  await editor.getByRole('button', { name: 'Delete note' }).click();
  await expect(editor.getByText('Note 1 / 1')).toBeVisible();
  await editor.getByRole('button', { name: 'Undo phrase edit' }).click();
  await expect(editor.getByText('Note 1 / 2')).toBeVisible();
  await editor.getByRole('button', { name: 'Redo phrase edit' }).click();
  await expect(editor.getByText('Note 1 / 1')).toBeVisible();
  await editor.getByRole('button', { name: 'Automation', exact: true }).click();
  await editor.getByLabel('Automation lane', { exact: true }).selectOption('heat');
  await editor.getByRole('button', { name: 'Add point' }).click();
  await editor.getByLabel('Point time · beats').fill('0.875');
  await editor.getByLabel('Point value').fill('0.7');
  await editor.getByRole('button', { name: 'Apply point' }).click();
  const rack = page.getByRole('region', { name: 'Phrase looper' });
  await rack.getByRole('button', { name: 'Play phrase' }).click();
  await expect(page.locator('[data-pitch="62"]')).toHaveClass(/lit/);
  await editor.getByRole('button', { name: 'Stop to edit' }).click();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  const project = parseProject(await readFile((await download.path())!, 'utf8')),
    layer = project.phrase.layers[0],
    notes = collectNotes(layer);
  expect(notes).toHaveLength(1);
  expect(notes[0]).toMatchObject({ start: 0.75, length: 1.5, pitch: 62, velocity: 100 / 127 });
  expect(pointsFor(layer, 'heat', 'keys', 60).map((p) => [p.beat, p.value])).toEqual([
    [0.875, 0.7],
  ]);
});

test.describe('touch phrase editing', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('tap a grid cell to compose and use exact automation values on a narrow display', async ({
    page,
  }) => {
    await page.goto('./?workspace=legacy');
    const editor = page.locator('.phrase-editor');
    await editor.locator('summary').tap();
    const grid = editor.getByRole('img', { name: 'Editable piano roll' });
    await grid.scrollIntoViewIfNeeded();
    const r = (await grid.boundingBox())!;
    await page.touchscreen.tap(
      r.x + 43 + (r.width - 43) / 8,
      r.y + 19 + ((54 + 15 - 60 + 0.5) / 16) * (r.height - 19),
    );
    await expect(editor.getByLabel('Pitch · MIDI')).toHaveValue('60');
    await expect(editor.getByLabel('Start · beats')).toHaveValue('1');
    expect(await editor.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(
      await editor.evaluate((el) => el.clientWidth + 1),
    );
    await editor.getByRole('button', { name: 'Automation', exact: true }).tap();
    await editor.getByLabel('Automation lane', { exact: true }).selectOption('bend');
    await editor.getByRole('button', { name: 'Add point' }).tap();
    await editor.getByLabel('Point value').fill('-0.375');
    await editor.getByRole('button', { name: 'Apply point' }).tap();
    await expect(editor.getByLabel('Point value')).toHaveValue('-0.375');
  });
});
