import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { dismissWavReceipt } from './wav-receipt';

const title = 'Glasshouse at Dusk';
const bankUrl = '**/instruments/kiln-bells.chromainstrument.json';

test('preview and reopen the four-track Kiln Bells score, then export its complete stereo mix', async ({ page }, info) => {
  test.setTimeout(120_000);
  let requests = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/kiln-bells.chromainstrument.json')) requests++;
  });
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Browse demo songs', exact: true }).click();
  const gallery = page.getByRole('dialog', { name: 'Demo songs' });
  await gallery.getByRole('searchbox').fill('Kiln Bells');
  expect(requests).toBe(0);
  await gallery.getByRole('button', { name: 'Listen to ' + title }).click();
  await expect(gallery.getByText('Playing preview · Glasshouse at Dusk · 0:14')).toBeVisible({ timeout: 20000 });
  expect(requests).toBeGreaterThan(0);
  await gallery.getByRole('button', { name: 'Open ' + title + ' in Studio' }).click();
  await expect(gallery).toBeHidden();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await expect(page.getByRole('spinbutton', { name: 'Tempo in BPM' })).toHaveValue('132');
  await studio.getByRole('button', { name: 'Arrange', exact: true }).click();
  const ruler = studio.getByRole('region', { name: 'Song clip editor' });
  await ruler.getByRole('button', { name: 'MIDI lane Kiln Bells · lead', exact: true }).click();
  const regions = ruler.getByLabel('Selected song region').locator('option');
  await expect(regions).toHaveCount(16);
  await expect(regions.filter({ hasText: 'Kiln Bells' })).toHaveCount(4);
  await expect(ruler.getByRole('button', { name: 'Drums lane Broken kick and hats', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  const [project] = await Promise.all([
    page.waitForEvent('download'), desk.getByRole('button', { name: 'Export JSON', exact: true }).click(),
  ]);
  const projectFile = info.outputPath('Glasshouse-at-Dusk.chromaforge.json');
  await project.saveAs(projectFile);
  const doc = JSON.parse(await readFile(projectFile, 'utf8'));
  expect(doc.version).toBe(11);
  expect(doc.studio.arrangement.map((step: { sceneId: string }) => step.sceneId)).toEqual(['s0', 's1', 's2', 's3']);
  expect(doc.sampleInstruments).toHaveLength(1);
  expect(doc.sampleInstruments[0].samples).toHaveLength(16);
  expect(doc.studio.tracks[0].patch.recordedBank).toMatch(/^user-sample-/);
  await desk.getByRole('button', { name: 'New session', exact: true }).click();
  await desk.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(desk).toBeHidden();
  // Reload the downloaded project with the original factory asset unavailable.
  await page.route(bankUrl, (route) => route.fulfill({ status: 404 }));
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await desk.getByLabel('Import project JSON').setInputFiles(projectFile);
  await expect(desk).toBeHidden();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await studio.getByRole('button', { name: 'Arrange', exact: true }).click();
  const rack = page.locator('.studio-exports');
  await rack.locator('summary').click();
  await rack.getByLabel('WAV precision').selectOption('pcm24');
  const [render] = await Promise.all([
    page.waitForEvent('download'), rack.getByRole('button', { name: 'Render WAV', exact: true }).click(),
  ]);
  const file = info.outputPath('Glasshouse-at-Dusk.wav');
  await render.saveAs(file);
  await dismissWavReceipt(page, render.suggestedFilename());
  const wav = await readFile(file);
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.readUInt16LE(22)).toBe(2);
  expect(wav.readUInt16LE(34)).toBe(24);
  expect(wav.readUInt32LE(24)).toBe(44100);
  expect(wav.readUInt32LE(40) / 6).toBe(817855);
  const framesPerScene = (8 * 60 / 132) * 44100;
  for (let scene = 0; scene < 4; scene++) {
    let energy = 0, count = 0;
    for (let i = Math.floor(scene * framesPerScene); i < (scene + 1) * framesPerScene; i += 16) {
      energy += (wav.readIntLE(44 + i * 6, 3) / 8388608) ** 2;
      count++;
    }
    expect(Math.sqrt(energy / count)).toBeGreaterThan(0.025);
  }
});

test('a missing demo asset preserves the current session and a retry loads the sampled score', async ({ page }) => {
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  const load = studio.getByRole('button', { name: 'Load demo', exact: true });
  await load.click();
  await expect(studio.getByRole('button', { name: 'Launch Pulse', exact: true })).toBeVisible();
  await studio.getByLabel('Demo session').selectOption(title);
  page.on('dialog', (dialog) => dialog.accept());
  await page.route(bankUrl, (route) => route.fulfill({ status: 503 }));
  await load.click();
  await expect(page.getByText('Demo unavailable. Could not open the Kiln Bells recordings. Try again.')).toBeVisible();
  await expect(studio.getByRole('button', { name: 'Launch Pulse', exact: true })).toBeVisible();
  await page.unroute(bankUrl);
  await load.click();
  await expect(studio.getByRole('button', { name: 'Launch Strike', exact: true })).toBeVisible();
  await expect(page.getByRole('spinbutton', { name: 'Tempo in BPM' })).toHaveValue('132');
});
