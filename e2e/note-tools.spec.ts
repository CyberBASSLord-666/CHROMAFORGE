import { expect, test } from '@playwright/test';
test('select non-adjacent notes with accessible controls, preview a velocity ramp, undo as one edit, then swing just a beat range', async ({
  page,
}) => {
  await page.goto('./?workspace=legacy');
  const editor = page.locator('.phrase-editor');
  await editor.locator('summary').click();
  const button = (name: string) => editor.getByRole('button', { name, exact: true }),
    velocity = editor.getByLabel('Velocity · MIDI');
  for (const beat of [0, 0.5, 1]) {
    await button('Add note').click();
    await editor.getByLabel('Start · beats', { exact: true }).fill(String(beat));
    await button('Apply note').click();
  }
  await button('Note tools').click();
  await button('Mark focused note').click();
  await button('Previous note').click();
  await button('Previous note').click();
  await button('Mark focused note').click();
  await editor.getByLabel('Note operation').selectOption('velocity');
  await editor.getByLabel('Opening velocity').fill('32');
  await editor.getByLabel('Closing velocity').fill('122');
  await expect(editor.getByText('2 selected · 2 would change')).toBeVisible();
  await button('Apply transform').click();
  await expect(velocity).toHaveValue('32');
  await button('Next note').click();
  await expect(velocity).toHaveValue('96');
  await button('Next note').click();
  await expect(velocity).toHaveValue('122');
  await button('Undo phrase edit').click();
  await expect(velocity).toHaveValue('96');
  await button('Redo phrase edit').click();
  await expect(velocity).toHaveValue('122');
  await editor.getByLabel('Range start · beats').fill('.5');
  await editor.getByLabel('Range end · beats').fill('1');
  await button('Select beat range').click();
  await editor.getByLabel('Note operation').selectOption('swing');
  await editor.getByLabel('Swing amount %').fill('100');
  await expect(editor.getByText('1 selected · 1 would change')).toBeVisible();
  await button('Apply transform').click();
  await button('Previous note').click();
  await expect(editor.getByLabel('Start · beats', { exact: true })).toHaveValue('0.75');
});
