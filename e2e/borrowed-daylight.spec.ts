import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { dismissWavReceipt } from './wav-receipt';
import { recording } from './wav-spectrum';

test('Borrowed Daylight previews, opens and exports a full studio master and an isolated recorded guitar', async ({
  page,
}, info) => {
  test.setTimeout(180_000);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Browse demo songs', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Demo songs' });
  await browser.getByRole('searchbox').fill('recorded guitar');
  await browser.getByRole('button', { name: 'Listen to Borrowed Daylight', exact: true }).click();
  await expect(browser.getByText('Playing preview · Borrowed Daylight · 0:20')).toBeVisible({
    timeout: 25000,
  });
  await browser
    .getByRole('button', { name: 'Open Borrowed Daylight in Studio', exact: true })
    .click();
  await expect(browser).toBeHidden();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await expect(
    studio.getByLabel('Demo session').locator('option', { hasText: 'Borrowed Daylight' }),
  ).toHaveCount(1);
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Borrowed Daylight');
  const [project] = await Promise.all([
    page.waitForEvent('download'),
    desk.getByRole('button', { name: 'Export JSON', exact: true }).click(),
  ]);
  const projectFile = info.outputPath('Borrowed-Daylight.chromaforge.json');
  await project.saveAs(projectFile);
  const saved = JSON.parse(await readFile(projectFile, 'utf8'));
  expect(saved.name).toBe('Borrowed Daylight');
  expect(
    saved.studio.tracks.filter(
      (track: { patch: { recordedBank?: string } }) => track.patch.recordedBank === 'steel-session',
    ),
  ).toHaveLength(3);
  expect(saved.studio.arrangement).toHaveLength(7);
  expect(saved.phrase.bpm).toBe(140);
  expect(project.suggestedFilename()).toBe('Borrowed-Daylight.chromaforge.json');
  await desk.getByRole('button', { name: 'New session', exact: true }).click();
  await desk.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(desk).toBeHidden();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await desk.getByLabel('Import project JSON').setInputFiles(projectFile);
  await expect(desk).toBeHidden();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await studio.getByRole('button', { name: 'Arrange', exact: true }).click();
  const rack = page.locator('.studio-exports');
  await rack.locator('summary').click();
  await rack.getByLabel('WAV precision').selectOption('pcm24');
  await rack.getByLabel('Effects tail').selectOption('2');
  const render = rack.getByRole('button', { name: 'Render WAV', exact: true });
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120_000 }),
    render.click(),
  ]);
  const file = info.outputPath('Borrowed-Daylight-24bit.wav');
  await download.saveAs(file);
  await dismissWavReceipt(page, download.suggestedFilename());
  const wav = await readFile(file);
  const rate = wav.readUInt32LE(24),
    frames = wav.readUInt32LE(40) / 6,
    beat = 60 / 140;
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.readUInt16LE(20)).toBe(1);
  expect(wav.readUInt16LE(22)).toBe(2);
  expect(wav.readUInt16LE(34)).toBe(24);
  expect(frames).toBe(Math.ceil((160 * beat + 2) * rate));
  expect(wav.length).toBe(44 + 6 * frames);
  function level(startSec: number, endSec: number) {
    const start = Math.floor(startSec * rate),
      end = Math.min(frames, Math.floor(endSec * rate));
    let energy = 0,
      peak = 0,
      sideEnergy = 0;
    for (let frame = start; frame < end; frame++) {
      const offset = 44 + 6 * frame;
      const left = wav.readIntLE(offset, 3) / 8388608,
        right = wav.readIntLE(offset + 3, 3) / 8388608;
      peak = Math.max(peak, Math.abs(left), Math.abs(right));
      energy += (left * left + right * right) / 2;
      sideEnergy += ((left - right) / 2) ** 2;
    }
    return {
      rms: Math.sqrt(energy / (end - start)),
      side: Math.sqrt(sideEnergy / (end - start)),
      peak,
    };
  }
  const boundaries = [0, 16, 48, 64, 96, 112, 144, 160];
  const sections = boundaries
    .slice(0, -1)
    .map((start, i) => level(start * beat, boundaries[i + 1] * beat));
  const release = level(160 * beat + 0.05, 160 * beat + 0.3);
  await info.attach('arrangement-levels', {
    body: JSON.stringify({ rate, frames, sections, release }, null, 2),
    contentType: 'application/json',
  });
  for (const section of sections) {
    expect(section.rms).toBeGreaterThan(0.002);
    expect(section.peak).toBeLessThan(0.9999);
  }
  expect(sections[3].rms).toBeGreaterThan(sections[0].rms * 1.3);
  expect(sections[5].rms).toBeGreaterThan(sections[4].rms * 1.2);
  expect(sections[3].side).toBeGreaterThan(0.003);
  expect(release.rms).toBeGreaterThan(0.00001);

  await rack.getByLabel('File to export').selectOption('track');
  await rack.getByLabel('Stem track').selectOption('bd-pick');
  await rack.getByLabel('Render range').selectOption('selection');
  await rack.getByLabel('Render start beat').fill('64');
  await rack.getByLabel('Render end beat').fill('68');
  await rack.getByLabel('Effects tail').selectOption('0');
  const amplitude = await recording(page, render);
  // The first chorus guitar phrase sings A4, G#4 and C#5 above the independent rhythm guitars.
  for (const [at, note, sustain] of [
    [0.03, 69, 1],
    [1.58, 68, 0.34],
    [2.03, 73, 1],
  ]) {
    expect(
      amplitude(440 * 2 ** ((note - 69) / 12), at * beat + 0.008, (at + sustain) * beat),
    ).toBeGreaterThan(0.0008);
  }
});

test('replacing a session from either demo picker keeps the project tempo undoable', async ({
  page,
}) => {
  await page.goto('./?workspace=legacy');
  const bpm = page.getByRole('spinbutton', { name: 'Tempo in BPM' });
  await bpm.fill('103');
  await bpm.press('Enter');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await studio.getByRole('button', { name: 'Load demo', exact: true }).click();
  await expect(bpm).toHaveValue('120');
  await page.getByRole('button', { name: 'Browse demo songs', exact: true }).click();
  const gallery = page.getByRole('dialog', { name: 'Demo songs' });
  await gallery.getByRole('searchbox').fill('Borrowed Daylight');
  const open = gallery.getByRole('button', { name: 'Open Borrowed Daylight in Studio' });
  await open.click();
  await expect(gallery.getByText(/arrangement with 8 tracks/)).toBeVisible();
  await gallery.getByRole('button', { name: 'Back to preview' }).click();
  await expect(open).toBeVisible();
  await open.click();
  await gallery.getByRole('button', { name: 'Replace Studio song' }).click();
  await expect(bpm).toHaveValue('140');
  const undo = studio.getByRole('button', { name: 'Undo Studio edit' });
  await undo.click();
  await expect(bpm).toHaveValue('120');
  await undo.click();
  await expect(bpm).toHaveValue('103');
});
