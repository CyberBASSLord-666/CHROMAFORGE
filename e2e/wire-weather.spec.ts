import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { dismissWavReceipt } from './wav-receipt';
import { recording } from './wav-spectrum';

test('Wire & Weather loads beside Circuit Bloom and renders four scored sections and the tuned wire hook', async ({
  page,
}, info) => {
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  const menu = studio.getByLabel('Demo session');
  await expect(menu).toHaveValue('Circuit Bloom');
  await menu.selectOption('Wire & Weather');
  await studio.getByRole('button', { name: 'Load demo', exact: true }).click();
  await studio.getByRole('button', { name: 'Arrange', exact: true }).click();
  const rack = page.locator('.studio-exports');
  await rack.locator('summary').click();
  await rack.getByLabel('File to export').selectOption('master');
  await rack.getByLabel('Effects tail').selectOption('2');
  const render = rack.getByRole('button', { name: 'Render WAV', exact: true });
  const [download] = await Promise.all([page.waitForEvent('download'), render.click()]);
  await dismissWavReceipt(page, download.suggestedFilename());
  const file = info.outputPath('Wire-and-Weather.wav');
  await download.saveAs(file);
  const bytes = await readFile(file);
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.readUInt16LE(20)).toBe(1);
  expect(bytes.readUInt16LE(22)).toBe(2);
  expect(bytes.readUInt16LE(34)).toBe(16);
  const rate = bytes.readUInt32LE(24),
    frames = bytes.readUInt32LE(40) / 4,
    secondsPerBeat = 60 / 143;
  expect(frames).toBe(Math.ceil((32 * secondsPerBeat + 2) * rate));
  expect(bytes.length).toBe(44 + frames * 4);
  const rms = (start: number, end: number) => {
    let power = 0,
      count = 0;
    for (let i = Math.floor(rate * start); i < Math.floor(rate * end); i++) {
      for (let c = 0; c < 2; c++) {
        const sample = bytes.readInt16LE(44 + 4 * i + 2 * c) / 32768;
        power += sample * sample;
        count++;
      }
    }
    return Math.sqrt(power / count);
  };
  const sectionStarts = [0, 8, 16, 24].map((beat) => beat * secondsPerBeat);
  const levels = sectionStarts.map((start) => rms(start, start + 8 * secondsPerBeat));
  const attacks = sectionStarts.map((start) => rms(start + 0.012, start + 0.105));
  for (const level of levels) expect(level).toBeGreaterThan(0.012);
  for (const attack of attacks) expect(attack).toBeGreaterThan(0.012);
  expect(levels[2]).toBeLessThan(levels[1] * 0.86);
  expect(levels[3]).toBeGreaterThan(levels[2] * 1.18);
  const tailRms = rms(32 * secondsPerBeat + 0.1, 32 * secondsPerBeat + 0.42);
  expect(tailRms).toBeGreaterThan(0.00003);
  await info.attach('section-levels', {
    body: JSON.stringify({ rate, frames, sectionsRms: levels, first93msRms: attacks, tailRms }),
    contentType: 'application/json',
  });
  // The sparse opening has no other pitched source in this stem. The hook
  // answers D4 with A4 three quarters of a beat later and C5 at beat 1.5.
  await rack.getByLabel('File to export').selectOption('track');
  await rack.getByLabel('Stem track').selectOption('ww-pick');
  await rack.getByLabel('Effects tail').selectOption('0');
  const wire = await recording(page, render);
  for (const [beat, note] of [
    [0, 62],
    [0.75, 69],
    [1.5, 72],
  ]) {
    const hz = 440 * 2 ** ((note - 69) / 12),
      start = beat * secondsPerBeat + 0.015;
    expect(wire(hz, start, start + 0.14)).toBeGreaterThan(0.008);
  }
});
