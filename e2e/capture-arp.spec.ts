import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { Project } from '../src/model';

// Digit 1 plays the real Cmaj7 pad: one trusted key event delivers all four
// pitches together. Separate automation commands can legitimately strum a chord.
const padPitches = [48, 52, 55, 59];
function checkPerformedGrid(project: Project, division: number, gate: number) {
  const events = project.phrase.layers.flatMap((layer) => layer.events);
  const attacks = events.flatMap(({ event, beat }) =>
    event.type === 'noteOn' ? [{ event, beat }] : [],
  );
  const releases = events.flatMap(({ event, beat }) =>
    event.type === 'noteOff' ? [{ event, beat }] : [],
  );
  expect(attacks.length).toBeGreaterThanOrEqual(7);
  expect(releases).toHaveLength(attacks.length);

  // The very first note can have been carried across the window start, and a
  // physical pedal/key release can shorten the final gate. Check every full
  // interior attack against the audio grid, including pitch phase across gaps.
  const interior = attacks.slice(1, -1);
  const anchor = interior[0];
  const pitchIndex = padPitches.indexOf(anchor.event.note);
  expect(pitchIndex).toBeGreaterThanOrEqual(0);
  let previous = -1,
    consecutive = 0,
    maxConsecutive = 0;
  for (const { event, beat } of interior) {
    const elapsed = (beat - anchor.beat) / division;
    const slot = Math.round(elapsed);
    expect(elapsed).toBeCloseTo(slot, 3);
    expect(slot).toBeGreaterThan(previous);
    expect(event.note).toBe(padPitches[(pitchIndex + slot) % padPitches.length]);
    const off = releases.find((v) => v.event.source === event.source && v.event.id === event.id);
    expect(off).toBeDefined();
    expect(off!.beat - beat).toBeCloseTo(division * gate, 3);
    consecutive = slot === previous + 1 ? consecutive + 1 : 1;
    maxConsecutive = Math.max(maxConsecutive, consecutive);
    previous = slot;
  }
  expect(maxConsecutive).toBeGreaterThanOrEqual(3);
  expect(new Set(interior.map((v) => v.event.note)).size).toBeGreaterThanOrEqual(3);
}

test('capture recalls the heard patch and generated arpeggio after an unarmed performance and a preset change', async ({
  page,
}) => {
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  const arp = page.getByRole('region', { name: 'Arpeggiator' });
  await arp.getByRole('switch', { name: 'Enable arpeggiator' }).click();
  await arp.getByLabel('Arpeggio gate').press('Home');
  await arp.getByRole('switch').focus();
  await page.keyboard.down('1');
  await page.waitForTimeout(550);
  // Browser input and timers share this thread. Audio keeps running through
  // the stall, and the next sounding attack must retain its musical phase.
  await page.evaluate(() => {
    const end = performance.now() + 210;
    while (performance.now() < end) {
      /* Simulated expensive UI work. */
    }
  });
  await page.waitForTimeout(920);
  await page.keyboard.up('1');
  await page.getByRole('button', { name: 'Next preset', exact: true }).click();
  await page.getByRole('button', { name: 'Capture last take', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Capture last take' });
  await review.getByLabel('Capture length').selectOption('1');
  await expect(review.getByText('Prism Current', { exact: true })).toBeVisible();
  await review.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(
    page.getByRole('button', { name: /Browse presets, current preset Subduction/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Capture last take', exact: true }).click();
  await review.getByRole('button', { name: 'Open captured take', exact: true }).click();
  await expect(
    page.getByRole('button', { name: /Browse presets, current preset Prism Current/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export JSON', exact: true }).click(),
  ]);
  const path = await download.path();
  if (!path) throw Error('No project file.');
  const project: Project = JSON.parse(await readFile(path, 'utf8'));
  expect(project.phrase.bars).toBe(1);
  checkPerformedGrid(project, 0.25, 0.1);
});

test('phrase recorder stores individually gated notes produced by a sustained arpeggio', async ({
  page,
}) => {
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  const arp = page.getByRole('region', { name: 'Arpeggiator' });
  await arp.getByRole('switch').click();
  await arp.getByLabel('Arpeggio division').selectOption('1/8');
  const loop = page.getByRole('region', { name: 'Phrase looper' });
  await loop.getByLabel('Loop length').selectOption('4');
  await loop.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(loop.locator('.cf-loop-state')).toHaveText('Recording');
  await page.keyboard.down('Backquote');
  await page.keyboard.down('1');
  await page.waitForTimeout(420);
  await page.keyboard.up('1');
  await page.waitForTimeout(1800);
  await page.keyboard.up('Backquote');
  await loop.getByRole('button', { name: 'Stop phrase' }).click();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export JSON', exact: true }).click(),
  ]);
  const path = await download.path();
  if (!path) throw Error('Missing exported take');
  const project: Project = JSON.parse(await readFile(path, 'utf8'));
  checkPerformedGrid(project, 0.5, 0.68);
  expect(project.arp.division).toBe('1/8');
});

test('arp mode clears the virtual pedal and pressure; parameter-only edits protect unsaved settings', async ({
  page,
}) => {
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  const keyboard = page.getByRole('region', { name: 'Performance keyboard' }),
    arp = page.getByRole('region', { name: 'Arpeggiator' });
  const pedal = keyboard.getByRole('button', { name: 'Sustain latch' });
  const pressure = keyboard.getByRole('slider', { name: 'Channel pressure' });
  await pedal.click();
  await pressure.press('End');
  await expect(pedal).toHaveAttribute('aria-pressed', 'true');
  await expect(pressure).toHaveValue('127');
  await arp.getByRole('switch').click();
  await expect(pedal).toHaveAttribute('aria-pressed', 'false');
  await expect(pressure).toHaveValue('0');
  await arp.getByRole('switch').click();
  await arp.getByLabel('Arpeggio octaves').selectOption('2');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'New session', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Unsaved changes' })).toBeVisible();
});
