import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { Project } from '../src/model';

test.use({ hasTouch: true, viewport: { width: 320, height: 568 } });

test('two simulated touch contacts record independent velocity, pressure, glissando and release', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Touch contact injection uses Chromium DevTools.');
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  const loop = page.getByRole('region', { name: 'Phrase looper' });
  await loop.getByLabel('Loop length').selectOption('8');
  await loop.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(loop.locator('.cf-loop-state')).toHaveText('Recording');
  const rack = page.getByRole('region', { name: 'Performance keyboard' });
  const getKey = (name: string) => rack.getByRole('button', { name: 'Play ' + name, exact: true });
  await getKey('C3').scrollIntoViewIfNeeded();
  const point = async (note: string, id: number, force: number) => {
    const r = await getKey(note).boundingBox();
    if (!r) throw Error('Missing playable key ' + note);
    expect(r.width).toBeGreaterThanOrEqual(24);
    return { id, force, x: r.x + r.width * 0.5, y: r.y + r.height * 0.82, radiusX: 3, radiusY: 3 };
  };
  expect((await getKey('C♯3').boundingBox())!.width).toBeGreaterThanOrEqual(24);
  const c = await point('C3', 1, 0.2),
    g = await point('G3', 2, 0.8),
    d = await point('D3', 1, 0.6);
  const driver = await page.context().newCDPSession(page);
  await driver.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [c] });
  await driver.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [c, g] });
  await expect(getKey('C3')).toHaveClass(/\blit\b/);
  await expect(getKey('G3')).toHaveClass(/\blit\b/);
  await driver.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [d, g] });
  await expect(getKey('D3')).toHaveClass(/\blit\b/);
  // Releasing just the second contact leaves the first finger's D sounding.
  await driver.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [g] });
  await expect(getKey('G3')).not.toHaveClass(/\blit\b/);
  await expect(getKey('D3')).toHaveClass(/\blit\b/);
  await driver.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await expect(getKey('D3')).not.toHaveClass(/\blit\b/);
  await loop.getByRole('button', { name: 'Stop phrase' }).click();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  const path = await download.path();
  if (!path) throw Error('Project export failed');
  const project: Project = JSON.parse(await readFile(path, 'utf8'));
  const events = project.phrase.layers.flatMap((layer) => layer.events.map((v) => v.event));
  const ons = events.filter((e) => e.type === 'noteOn');
  const offs = events.filter((e) => e.type === 'noteOff');
  expect(ons.map((e) => e.note)).toEqual([48, 55, 50]);
  expect(ons.map((e) => Math.round(e.velocity * 127))).toEqual([36, 87, 70]);
  expect(offs.map((e) => e.id).sort()).toEqual(ons.map((e) => e.id).sort());
  expect(events.some((e) => e.type === 'pressure' && e.note === 55 && e.value > 0.75)).toBeTruthy();
});

test('simulated pen force adds polyphonic aftertouch without changing a fixed attack', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Pen contact injection uses Chromium DevTools.');
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  const rack = page.getByRole('region', { name: 'Performance keyboard' });
  await rack.getByLabel('Velocity mode').selectOption('fixed');
  await rack.getByLabel('Attack velocity').press('End');
  const loop = page.getByRole('region', { name: 'Phrase looper' });
  await loop.getByLabel('Loop length').selectOption('8');
  await loop.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(loop.locator('.cf-loop-state')).toHaveText('Recording');
  const key = rack.getByRole('button', { name: 'Play D3', exact: true });
  await key.scrollIntoViewIfNeeded();
  const box = await key.boundingBox();
  if (!box) throw Error('D3 is missing');
  const pos = {
    x: box.x + box.width * 0.5,
    y: box.y + box.height * 0.78,
    pointerType: 'pen',
  } as const;
  const driver = await page.context().newCDPSession(page);
  await driver.send('Input.dispatchMouseEvent', {
    ...pos,
    type: 'mousePressed',
    button: 'left',
    buttons: 1,
    force: 0.23,
  });
  await expect(key).toHaveClass(/\blit\b/);
  await driver.send('Input.dispatchMouseEvent', {
    ...pos,
    y: pos.y + 3,
    type: 'mouseMoved',
    button: 'none',
    buttons: 1,
    force: 0.87,
  });
  await driver.send('Input.dispatchMouseEvent', {
    ...pos,
    type: 'mouseReleased',
    button: 'left',
    buttons: 0,
    force: 0,
  });
  await expect(key).not.toHaveClass(/\blit\b/);
  await loop.getByRole('button', { name: 'Stop phrase' }).click();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  const path = await download.path();
  if (!path) throw Error('Project export failed');
  const project: Project = JSON.parse(await readFile(path, 'utf8'));
  const events = project.phrase.layers.flatMap((l) => l.events.map((v) => v.event));
  const attacks = events.filter((e) => e.type === 'noteOn');
  expect(attacks).toHaveLength(1);
  expect(attacks[0]).toMatchObject({ note: 50, velocity: 1 });
  const pressure = events.filter((e) => e.type === 'pressure' && e.note === 50);
  expect(pressure.map((e) => ('value' in e ? Math.round(e.value * 127) : -1))).toEqual([
    29, 110, 0,
  ]);
});
