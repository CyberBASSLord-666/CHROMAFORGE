import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, type Project } from '../src/model';

const projectDesk = (page: Page) => page.getByRole('dialog', { name: 'Project desk' });
// The spectral canvas pauses offscreen. The audio status keeps measuring while editing below it.
const voices = (page: Page) => page.getByTestId('synth-voice-count');

async function exportFromDesk(page: Page): Promise<Project> {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    projectDesk(page).getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  const path = await file.path();
  if (!path) throw new Error('The project was not downloaded');
  return JSON.parse(await readFile(path, 'utf8')) as Project;
}

test('virtual chord, velocity, pressure and pedal round-trip through recording, local save and version 1 import', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  const keys = page.getByRole('region', { name: 'Performance keyboard' });
  const looper = page.getByRole('region', { name: 'Phrase looper' });
  const velocity = keys.getByRole('slider', { name: 'Attack velocity' });
  const mode = keys.getByRole('combobox', { name: 'Velocity mode' });
  const pressure = keys.getByRole('slider', { name: 'Channel pressure' });
  const latch = keys.getByRole('button', { name: 'Sustain latch' });

  await mode.selectOption('fixed');
  await velocity.press('End');
  await velocity.press('ArrowLeft');
  await expect(velocity).toHaveValue('126');
  await keys.getByRole('button', { name: 'Pads', exact: true }).click();
  await keys.getByLabel('Pad root').selectOption('2');
  await keys.getByLabel('Pad scale').selectOption('minor');
  await page.getByText('Virtual faders', { exact: true }).click();
  await page.getByRole('button', { name: 'Edit assignments', exact: true }).click();
  await page.getByLabel('Fader 1 assignment').selectOption('noise');
  const fader = page.getByRole('slider', { name: 'Fader 1: Noise level', exact: true });
  await looper.getByLabel('Loop length').selectOption('8');
  await looper.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(looper.locator('.cf-loop-state')).toHaveText('Recording');

  await latch.click();
  await expect(latch).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.down('1');
  await expect(voices(page)).toHaveText('4 voices');
  await pressure.press('End');
  await fader.press('End');
  await page.keyboard.up('1');
  // The live finger lifts before the pedal. Recorded note-offs and audible
  // sustained voices must both be visible at the same time.
  await expect(looper.getByRole('img')).toHaveAccessibleName(/4 recorded notes/);
  // Wait beyond this patch's release envelope so its decay cannot mimic sustain.
  await page.waitForTimeout((FACTORY_PRESETS[0].release + 0.3) * 1000);
  await expect(voices(page)).toHaveText('4 voices');
  await pressure.press('Home');
  await latch.click();
  await expect(latch).toHaveAttribute('aria-pressed', 'false');
  await expect(voices(page)).toHaveText('0 voices');
  await looper.getByRole('button', { name: 'Stop phrase' }).click();

  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = projectDesk(page);
  await desk.getByLabel('Session name').fill('Virtual pedal study');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /Virtual pedal study/ })).toBeVisible();
  const take = await exportFromDesk(page);
  expect(take.version).toBe(4);
  expect(take.controller).toMatchObject({
    velocity: 126,
    velocityMode: 'fixed',
    layout: 'pads',
    padRoot: 2,
    padScale: 'minor',
  });
  expect(take.controller.faders[0]).toBe('noise');
  expect(take.patch.noise).toBe(1);
  expect(take.phrase.layers).toHaveLength(1);
  const events = take.phrase.layers[0].events;
  const attacks = events.filter((e) => e.event.type === 'noteOn').map((e) => e.event);
  const releases = events.filter((e) => e.event.type === 'noteOff').map((e) => e.event);
  expect(attacks.map((e) => e.type === 'noteOn' && e.note)).toEqual([50, 53, 57, 60]);
  for (const attack of attacks) {
    if (attack.type !== 'noteOn') throw new Error('Expected a note-on');
    expect(attack.velocity).toBeCloseTo(126 / 127, 5);
    expect(releases).toContainEqual(expect.objectContaining({ id: attack.id, note: attack.note }));
  }
  expect(events).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ event: expect.objectContaining({ type: 'pressure', value: 1 }) }),
      expect.objectContaining({ event: expect.objectContaining({ type: 'pressure', value: 0 }) }),
      expect.objectContaining({
        event: expect.objectContaining({ type: 'automation', target: 'noise', value: 1 }),
      }),
    ]),
  );
  const pedal = events.filter((e) => e.event.type === 'sustain');
  expect(pedal.map((e) => e.event.type === 'sustain' && e.event.value)).toEqual([1, 0]);
  const lastRelease = Math.max(
    ...events.filter((e) => e.event.type === 'noteOff').map((e) => e.beat),
  );
  expect(pedal[1].beat).toBeGreaterThan(lastRelease);

  await page.reload();
  await expect(velocity).toHaveValue('126');
  await expect(mode).toHaveValue('fixed');
  await expect(keys.getByLabel('Pad root')).toHaveValue('2');
  await expect(keys.getByLabel('Pad scale')).toHaveValue('minor');
  await expect(latch).toHaveAttribute('aria-pressed', 'false');
  await expect(pressure).toHaveValue('0');
  if (!(await fader.isVisible())) await page.getByText('Virtual faders', { exact: true }).click();
  await expect(fader).toBeVisible();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  expect(await exportFromDesk(page)).toEqual(take);
  await desk.getByRole('button', { name: 'Close dialog' }).click();

  await looper.getByRole('button', { name: 'Play phrase' }).click();
  await expect(voices(page)).toHaveText('4 voices');
  await looper.getByRole('button', { name: 'Stop phrase' }).click();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  // Early transport stops may leave a recorded automation lane at any of its
  // played values. Make the dirty state deterministic before testing import.
  await desk.getByLabel('Session name').fill('Unsaved replay');
  const { controller, ...oldFields } = take;
  expect(controller.velocityMode).toBe('fixed');
  await desk.getByLabel('Import project JSON').setInputFiles({
    name: 'legacy-v1.chromaforge.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...oldFields, version: 1 })),
  });
  await desk.getByRole('button', { name: 'Discard changes' }).click();
  await expect(desk).toHaveCount(0);
  await expect(velocity).toHaveValue('104');
  await expect(mode).toHaveValue('expressive');
  await expect(keys.getByRole('button', { name: 'Play C3', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const migrated = await exportFromDesk(page);
  expect(migrated.version).toBe(4);
  expect(migrated.phrase).toEqual(take.phrase);
  expect(migrated.patch).toEqual(take.patch);
  expect(migrated.midi).toEqual(take.midi);
});

test('losing window focus releases a held virtual chord and pedal, and the same shortcut plays again', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  const keys = page.getByRole('region', { name: 'Performance keyboard' });
  const latch = keys.getByRole('button', { name: 'Sustain latch' });
  await latch.click();
  await page.keyboard.down('2');
  await expect(voices(page)).toHaveText('4 voices');
  // A headless window manager cannot reliably activate a second real window.
  // Dispatch only the lifecycle event; every note and pedal uses the public UI.
  await page.evaluate(() => window.dispatchEvent(new FocusEvent('blur')));
  await expect(latch).toHaveAttribute('aria-pressed', 'false');
  await expect(voices(page)).toHaveText('0 voices');
  await page.keyboard.up('2');
  await page.keyboard.down('2');
  await expect(voices(page)).toHaveText('4 voices');
  await page.keyboard.up('2');
  await expect(voices(page)).toHaveText('0 voices');
});

test.describe('small touch screen', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });
  test('stage sliders have accessible names, touch-sized hit targets, and restore focus', async ({
    page,
  }) => {
    await page.goto('/?workspace=legacy');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    const settings = page.getByRole('button', { name: 'Open field settings' });
    await settings.tap();
    const dialog = page.getByRole('dialog', { name: 'Spectral field settings' });
    for (const label of ['Filter cutoff', 'Resonance', 'Base hue', 'Rotate all colors']) {
      const slider = dialog.getByRole('slider', { name: label, exact: true });
      await expect(slider).toBeVisible();
      expect((await slider.boundingBox())!.height).toBeGreaterThanOrEqual(24);
    }
    const rotation = dialog.getByRole('slider', { name: 'Rotate all colors' });
    await rotation.press('End');
    await expect(rotation).toHaveValue('360');
    await dialog.getByRole('button', { name: 'Close field settings' }).tap();
    await expect(dialog).toHaveCount(0);
    await expect(settings).toBeFocused();
  });
});
