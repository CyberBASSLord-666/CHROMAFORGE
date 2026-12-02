import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { installSimulatedInput } from './sim-midi-input';

declare global {
  interface Window {
    fieldPaints: number;
  }
}

const frames = (page: Page) => page.evaluate(() => window.fieldPaints);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function paused(page: Page) {
  const before = await frames(page);
  // A visible idle field ordinarily paints multiple frames within this interval.
  await page.waitForTimeout(400);
  expect(await frames(page)).toBe(before);
}
async function fieldState(page: Page) {
  return page.locator('.cf-field-surface').evaluate((field) => {
    const bounds = field.getBoundingClientRect();
    return {
      paints: window.fieldPaints,
      visibility: document.visibilityState,
      dialogs: document.querySelectorAll('dialog[open]').length,
      inView:
        bounds.width > 0 &&
        bounds.height > 0 &&
        bounds.bottom > 0 &&
        bounds.top < innerHeight &&
        bounds.right > 0 &&
        bounds.left < innerWidth,
      top: Math.round(bounds.top),
      bottom: Math.round(bounds.bottom),
      viewportHeight: innerHeight,
      scrollTop: Math.round(scrollY),
      focused:
        document.activeElement?.getAttribute('aria-label') ??
        document.activeElement?.textContent?.slice(0, 45),
    };
  });
}
async function resumed(page: Page) {
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  const restored = await fieldState(page);
  test.info().annotations.push({
    type: 'Field after focus restoration',
    description: JSON.stringify(restored),
  });
  if (restored.visibility !== 'visible') await page.bringToFront();
  if (!restored.inView) await page.locator('.cf-field-surface').scrollIntoViewIfNeeded();
  await expect(page.locator('.cf-field-surface')).toBeInViewport();
  const before = await frames(page);
  await expect
    .poll(async () => {
      const state = await fieldState(page);
      return { ...state, resumed: state.paints > before + 2 };
    })
    .toMatchObject({ visibility: 'visible', dialogs: 0, inView: true, resumed: true });
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    window.fieldPaints = 0;
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.closest('.cf-field-surface')) window.fieldPaints++;
      return clear.apply(this, args);
    };
  });
});

test('visible field freezes through nested dialogs while MIDI, WAV recording and level analysis stay active', async ({
  page,
}) => {
  await installSimulatedInput(page);
  await page.goto('/?workspace=legacy');
  await button(page, 'Start audio').click();
  await button(page, 'Connect MIDI').click();
  const midi = page.getByRole('dialog', { name: 'MIDI connections' });
  await expect(midi.getByLabel('Input device')).toHaveValue('test:keyboard');
  await midi.getByRole('button', { name: 'Close dialog' }).click();
  await resumed(page);
  await button(page, 'Record WAV').click();
  await button(page, 'Project').click();
  const project = page.getByRole('dialog', { name: 'Project desk' });
  await expect(project).toBeVisible();
  expect(
    await page.locator('.cf-field-surface').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
    }),
  ).toBe(true);
  await paused(page);
  await project.getByRole('button', { name: 'Recordings', exact: true }).click();
  const shelf = page.getByRole('dialog', { name: 'Recordings', exact: true });
  await expect(shelf).toBeVisible();
  const beforeChord = await frames(page);
  // Feed the browser MIDI input only while the stage is frozen. Leave Web Audio unmocked.
  await page.evaluate(() => {
    for (const note of [60, 64, 67]) window.chromaforgeTestMidi.message([0x90, note, 105]);
  });
  await page.waitForTimeout(450);
  await page.evaluate(() => {
    for (const note of [60, 64, 67]) window.chromaforgeTestMidi.message([0x80, note, 0]);
  });
  expect(await frames(page)).toBe(beforeChord);
  await shelf.getByRole('button', { name: 'Close dialog' }).click();
  await expect(project).toBeVisible();
  await paused(page);
  await project.getByRole('button', { name: 'Close dialog' }).click();
  await resumed(page);
  const [wav] = await Promise.all([
    page.waitForEvent('download'),
    button(page, 'Finish WAV').click(),
  ]);
  const bytes = await readFile((await wav.path())!);
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
  let energy = 0;
  for (let i = 44; i < bytes.length; i += 2) energy += bytes.readInt16LE(i) ** 2;
  expect(Math.sqrt(energy / ((bytes.length - 44) / 2))).toBeGreaterThan(100);
  const receipt = page.getByRole('dialog', { name: 'Your WAV recording' });
  const beforeAnalysis = await frames(page);
  await receipt.getByRole('button', { name: 'Analyze recording levels' }).click();
  await expect(receipt.getByLabel('Measured file levels')).toContainText('LUFS', {
    timeout: 15000,
  });
  expect(await frames(page)).toBe(beforeAnalysis);
  await receipt.getByRole('button', { name: 'Close dialog' }).click();
  await resumed(page);
  await button(page, 'Open field settings').click();
  await paused(page);
  await button(page, 'Close field settings').click();
  await resumed(page);
  await button(page, 'Learn').click();
  await paused(page);
  await button(page, 'Close lessons').click();
  await resumed(page);
});

test('scrolling back to the field on a small display resumes real canvas painting', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 540 });
  await page.goto('/?workspace=legacy');
  await resumed(page);
  const field = page.locator('.cf-field-surface');
  await page.evaluate(() =>
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }),
  );
  await expect(field).not.toBeInViewport();
  // Let IntersectionObserver deliver the viewport change before sampling the offscreen interval.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await paused(page);
  await field.scrollIntoViewIfNeeded();
  await resumed(page);
});
