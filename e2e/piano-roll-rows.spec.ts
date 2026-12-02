import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { exportProject, FACTORY_PRESETS, makeProject, parseProject } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase, type Layer } from '../src/loop/phrase';
import { collectNotes } from '../src/editor/sequence';

function layer(id: string, pitches: number[], spacing: number): Layer {
  return {
    id,
    events: pitches.flatMap((note, i) => {
      const key = { source: 'keys', id: id + i, note },
        beat = i * spacing;
      return [
        { beat, event: { ...key, type: 'noteOn' as const, velocity: 0.7 } },
        {
          beat: beat + spacing / 4,
          event: {
            ...key,
            type: 'noteExpression' as const,
            dimension: 'slide' as const,
            value: 0.4,
          },
        },
        { beat: beat + spacing * 0.75, event: { ...key, type: 'noteOff' as const } },
      ];
    }),
  };
}
async function load(page: Page) {
  const phrase = emptyPhrase();
  phrase.bars = 2;
  phrase.layers = [
    layer('wide', [48, 61, 79], 1),
    layer(
      'steps',
      Array.from({ length: 19 }, (_, i) => 42 + i),
      0.25,
    ),
  ];
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  const song = makeProject('Pitch rows', FACTORY_PRESETS[0], phrase, defaultMidiSettings());
  await desk.getByLabel('Import project JSON').setInputFiles({
    name: 'rows.json',
    mimeType: 'application/json',
    buffer: Buffer.from(exportProject(song)),
  });
  await expect(desk).toBeHidden();
  const editor = page.locator('.phrase-editor');
  await editor.locator('summary').click();
  return { editor, phrase };
}
async function save(page: Page) {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export JSON', exact: true }).click(),
  ]);
  const doc = parseProject(await readFile((await download.path())!, 'utf8'));
  await page.keyboard.press('Escape');
  return doc;
}

test('fold and scale keep original pitches, let a player drag a displayed interval and preserve its note expression', async ({
  page,
}) => {
  const { editor, phrase } = await load(page);
  const view = editor.getByLabel('Pitch rows', { exact: true });
  await view.selectOption('fold');
  const pitch = editor.getByLabel('Add at pitch', { exact: true });
  expect(
    await pitch
      .locator('option')
      .evaluateAll((items) => items.map((item) => (item as HTMLOptionElement).value)),
  ).toEqual(['48', '61', '79']);
  await editor.getByRole('button', { name: 'Next note', exact: true }).click();
  await view.selectOption('scale');
  await expect(pitch.locator('option[value="61"]')).toContainText('outside scale');
  await editor.getByLabel('Pitch row root').selectOption('1');
  await editor.getByLabel('Pitch row scale').selectOption('Dorian');
  const untouched = await save(page);
  expect(untouched.phrase.layers).toEqual(phrase.layers);
  await view.selectOption('fold');
  const grid = editor.getByRole('img', { name: 'Editable piano roll' });
  await grid.scrollIntoViewIfNeeded();
  const rect = (await grid.boundingBox())!;
  const x = (beat: number) => rect.x + 43 + ((rect.width - 43) * beat) / 8;
  const y = (row: number, count: number) =>
    rect.y + 19 + ((rect.height - 19) * (count - row - 0.5)) / count;
  await page.mouse.move(x(1.2), y(1, 3));
  await page.mouse.down();
  await page.mouse.move(x(1.2), y(2, 3), { steps: 4 });
  await page.mouse.up();
  await expect(editor.getByLabel('Pitch · MIDI')).toHaveValue('79');
  const edited = await save(page);
  const note = collectNotes(edited.phrase.layers[0]).find((n) => n.id === 'wide1')!;
  expect(note).toMatchObject({ pitch: 79, start: 1, length: 0.75 });
  expect(note.expression).toHaveLength(1);
  expect(note.expression[0]).toMatchObject({ dimension: 'slide', value: 0.4 });
  await editor.getByRole('button', { name: 'Undo phrase edit' }).click();
  const reset = await save(page);
  expect(reset.phrase.layers).toEqual(phrase.layers);
});

test.describe('narrow touch piano roll', () => {
  test.use({ viewport: { width: 320, height: 720 }, hasTouch: true });
  test('tap a folded row, page nineteen pitches with the keyboard, and seed an empty source', async ({
    page,
  }) => {
    const { editor } = await load(page);
    await editor.getByLabel('Pitch rows', { exact: true }).selectOption('fold');
    const grid = editor.getByRole('img', { name: 'Editable piano roll' });
    await grid.scrollIntoViewIfNeeded();
    const rect = (await grid.boundingBox())!;
    await page.touchscreen.tap(
      rect.x + 43 + (rect.width - 43) / 2,
      rect.y + 19 + (rect.height - 19) / 6,
    );
    await expect(editor.getByLabel('Pitch · MIDI')).toHaveValue('79');
    await expect(editor.getByLabel('Start · beats')).toHaveValue('4');
    await editor.getByLabel('Editor layer').selectOption('steps');
    await expect(editor.getByText(/Pitch page 1 of 2/)).toBeVisible();
    const next = editor.getByLabel('Raise piano roll range');
    await next.focus();
    await page.keyboard.press('Enter');
    await expect(editor.getByText(/Pitch page 2 of 2/)).toBeVisible();
    const row = editor.getByLabel('Add at pitch', { exact: true });
    expect(
      await row
        .locator('option')
        .evaluateAll((items) => items.map((item) => (item as HTMLOptionElement).value)),
    ).toEqual(['58', '59', '60']);
    await row.selectOption('59');
    await editor.getByRole('button', { name: 'Add note', exact: true }).click();
    await expect(editor.getByLabel('Pitch · MIDI')).toHaveValue('59');
    await editor.getByLabel('Editor layer').selectOption('new');
    await expect(editor.getByText('Draw your first note to fold this source.')).toBeVisible();
    await row.selectOption('65');
    await editor.getByRole('button', { name: 'Add note', exact: true }).click();
    await expect(row.locator('option')).toHaveCount(1);
    await expect(row).toHaveValue('65');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
  });
});
