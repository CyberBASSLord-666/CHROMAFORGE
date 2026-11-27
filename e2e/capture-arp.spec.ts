import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { Project } from '../src/model';

test('capture recalls the heard patch and generated arpeggio after an unarmed performance and a preset change', async ({
  page,
}) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  const arp = page.getByRole('region', { name: 'Arpeggiator' });
  await arp.getByRole('switch', { name: 'Enable arpeggiator' }).click();
  await arp.getByLabel('Arpeggio gate').press('Home');
  await arp.getByRole('switch').focus();
  for (const k of ['a', 'd', 'g']) await page.keyboard.down(k);
  await page.waitForTimeout(820);
  for (const k of ['a', 'd', 'g']) await page.keyboard.up(k);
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
  const events = project.phrase.layers.flatMap((l) => l.events);
  const attacks = events.filter((v) => v.event.type === 'noteOn'),
    offs = events.filter((v) => v.event.type === 'noteOff');
  expect(attacks.length).toBeGreaterThanOrEqual(5);
  expect(offs.length).toBe(attacks.length);
  expect(attacks.slice(0, 3).map((v) => 'note' in v.event && v.event.note)).toEqual([48, 52, 55]);
  expect(attacks[1].beat - attacks[0].beat).toBeCloseTo(0.25, 2);
  expect(offs[0].beat - attacks[0].beat).toBeCloseTo(0.025, 2);
});

test('phrase recorder stores individually gated notes produced by a sustained arpeggio', async ({
  page,
}) => {
  await page.goto('./');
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
  await page.keyboard.down('a');
  await page.keyboard.down('g');
  await page.waitForTimeout(310);
  await page.keyboard.up('a');
  await page.keyboard.up('g');
  await page.waitForTimeout(1000);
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
  const events = project.phrase.layers.flatMap((l) => l.events);
  const starts = events.filter((v) => v.event.type === 'noteOn'),
    ends = events.filter((v) => v.event.type === 'noteOff');
  expect(starts.length).toBeGreaterThanOrEqual(4);
  expect(ends.length).toBe(starts.length);
  expect(starts.slice(0, 4).map((v) => 'note' in v.event && v.event.note)).toEqual([
    48, 55, 48, 55,
  ]);
  expect(starts[1].beat - starts[0].beat).toBeCloseTo(0.5, 2);
  expect(ends[0].beat - starts[0].beat).toBeCloseTo(0.34, 2);
  expect(project.arp.division).toBe('1/8');
});

test('arp mode clears the virtual pedal and pressure; parameter-only edits protect unsaved settings', async ({
  page,
}) => {
  await page.goto('./');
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
