import { expect, test, type Locator } from '@playwright/test';
import { encodeWav } from '../src/audio/wav';
const assertFits = async (el: Locator) =>
  expect(await el.evaluate((x) => x.scrollWidth - x.clientWidth)).toBeLessThanOrEqual(2);
test.describe('touch editing', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 568 } });
  test('select a later scene and program its last sixteenth without horizontal panning, then edit after rotation', async ({
    page,
  }) => {
    await page.goto('./?workspace=legacy');
    await page.getByRole('button', { name: 'Studio', exact: true }).tap();
    const studio = page.getByRole('region', { name: 'Multitrack studio' });
    const button = (s: string) => studio.getByRole('button', { name: s, exact: true });
    await studio.getByLabel('New track type').selectOption('drums');
    await button('Add track').tap();
    await button('Add scene').tap();
    await studio.getByLabel('Session scene', { exact: true }).selectOption({ index: 0 });
    await button('Next session scene').tap();
    await button('Edit drum beat 4').tap();
    await button('Kick step 16').tap();
    await expect(button('Kick step 16')).toHaveAttribute('aria-pressed', 'true');
    expect((await button('Kick step 16').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await assertFits(studio.locator('.studio-steps'));
    await assertFits(studio.locator('.studio-grid-scroll'));
    await page.setViewportSize({ width: 844, height: 390 });
    await button('Arrange').tap();
    await button('Add to arrangement').tap();
    await studio.getByLabel('Repeats for section 1').selectOption('3');
    await assertFits(studio);
    await button('Mixer').tap();
    await button('Mute Drums 1').tap();
    await expect(button('Mute Drums 1')).toHaveAttribute('aria-pressed', 'true');
  });
  test('fit a take then select an audio passage at tablet size; edit it from a keyboard after rotation', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('./?workspace=legacy');
    await page.getByRole('button', { name: 'Timeline', exact: true }).tap();
    const wav = encodeWav([new Float32Array(8000 * 2 * 4).fill(0.15).buffer], 8000, 'float32');
    await page
      .getByLabel('Import timeline audio file')
      .setInputFiles({
        name: 'Practice.wav',
        mimeType: 'audio/wav',
        buffer: Buffer.from(await wav.arrayBuffer()),
      });
    const editor = page.getByRole('region', { name: 'Timeline editor' });
    await editor.getByRole('button', { name: 'Fit take' }).tap();
    const lane = editor.getByRole('button', { name: 'Select range on take Practice.wav' });
    await lane.scrollIntoViewIfNeeded();
    const box = (await lane.boundingBox())!,
      y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    for (const [type, part] of [
      ['touchStart', 0.25],
      ['touchMove', 0.47],
      ['touchMove', 0.75],
      ['touchEnd', 0],
    ] as const)
      await cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: box.x + box.width * part, y }],
      });
    await expect(editor.getByLabel('Range start beat')).toHaveValue('2');
    await expect(editor.getByLabel('Range end beat')).toHaveValue('6');
    await page.setViewportSize({ width: 1024, height: 768 });
    await lane.focus();
    await lane.press('ArrowRight');
    await expect(editor.getByLabel('Cursor beat')).toHaveValue('2.25');
    await assertFits(editor);
  });
  test('window the piano roll into bar two on a phone and place the exact note by tapping', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('./?workspace=legacy');
    const editor = page.locator('.phrase-editor');
    await editor.locator('summary').tap();
    await editor
      .getByRole('combobox', { name: 'Piano roll time window', exact: true })
      .selectOption('1');
    await editor.getByRole('button', { name: 'Next piano roll page' }).tap();
    await expect(editor.getByText('Beats 4–8')).toBeVisible();
    const grid = editor.getByRole('img', { name: 'Editable piano roll' });
    await grid.scrollIntoViewIfNeeded();
    const box = (await grid.boundingBox())!;
    await page.touchscreen.tap(
      box.x + 43 + (box.width - 43) * 0.25,
      box.y + 19 + ((box.height - 19) * 9.5) / 16,
    );
    await expect(editor.getByLabel('Start · beats', { exact: true })).toHaveValue('5');
    await expect(editor.getByLabel('Pitch · MIDI')).toHaveValue('60');
    await editor.getByRole('button', { name: 'Undo phrase edit' }).tap();
    await expect(editor.getByText('No notes', { exact: true })).toBeVisible();
    await assertFits(editor);
    const composer = page.locator('.clip-sources');
    await composer.locator('summary').tap();
    await composer.getByRole('combobox', { name: 'Key', exact: true }).selectOption('7');
    await composer.getByRole('button', { name: 'Prepare pattern' }).tap();
    await composer.getByRole('button', { name: 'Load into looper' }).tap();
    await expect(editor.getByLabel('Pitch · MIDI')).toBeVisible();
    await assertFits(composer);
  });
});
test('precision design at 200% zoom and ultrawide conductor layout', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('./?workspace=legacy');
  await page.addStyleTag({ content: 'html{zoom:2}' });
  await page.getByRole('button', { name: 'Sound design', exact: true }).click();
  const panel = page.locator('.cd-designer');
  await panel.getByRole('button', { name: 'Edit Fine detune value', exact: true }).click();
  const form = panel.getByRole('form', { name: 'Fine detune precision editor' });
  await form.getByRole('spinbutton').fill('7.25');
  await form.getByRole('spinbutton').press('Enter');
  await expect(panel.getByRole('slider', { name: 'Fine detune', exact: true })).toHaveValue('7.25');
  await assertFits(panel);
  await page.addStyleTag({ content: 'html{zoom:1}' });
  await page.setViewportSize({ width: 2560, height: 1080 });
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Load demo', exact: true }).click();
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const conductor = (await page.locator('.studio-conductor').boundingBox())!,
    sequence = (await page.locator('.studio-arrangement').boundingBox())!;
  expect(sequence.x).toBeGreaterThan(conductor.x + conductor.width);
  expect(Math.abs(sequence.y - conductor.y)).toBeLessThan(5);
});
