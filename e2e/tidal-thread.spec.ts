import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { parseProject } from '../src/model';
import { collectNotes } from '../src/editor/sequence';
import { dismissWavReceipt } from './wav-receipt';

test('Tidal Thread previews, opens, survives portable-project import, and prints a stereo master with six sounding sections', async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Browse demo songs', exact: true }).click();
  const browser = page.getByRole('dialog', { name: 'Demo songs' });
  await browser.getByRole('searchbox').fill('Tidal Thread');
  await browser.getByRole('button', { name: 'Listen to Tidal Thread', exact: true }).click();
  await expect(browser.getByText(/Playing preview · Tidal Thread/)).toBeVisible({ timeout: 25000 });
  await browser.getByRole('button', { name: 'Open Tidal Thread in Studio', exact: true }).click();
  await expect(browser).toBeHidden();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Tidal Thread');
  const [json] = await Promise.all([
    page.waitForEvent('download'),
    desk.getByRole('button', { name: 'Export JSON', exact: true }).click(),
  ]);
  const projectFile = info.outputPath('Tidal-Thread.chromaforge.json');
  await json.saveAs(projectFile);
  const project = parseProject(await readFile(projectFile, 'utf8'));
  const studio = project.studio!;
  expect(studio.tracks).toHaveLength(5);
  expect(project.phrase.bpm).toBe(106);
  expect(studio.arrangement).toHaveLength(6);
  const clip = studio.tracks[0].clips[studio.scenes[0].id];
  expect(clip.kind).toBe('synth');
  if (clip.kind !== 'synth') throw Error('Missing reeds');
  const [held, bent] = collectNotes(clip.phrase.layers[0]);
  expect(held.expression.filter((p) => p.dimension === 'pitch').every((p) => p.value === 0)).toBe(
    true,
  );
  expect(bent.expression.filter((p) => p.dimension === 'pitch').at(-1)?.value).toBe(2);
  await desk.getByRole('button', { name: 'New session', exact: true }).click();
  await desk.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await desk.getByLabel('Import project JSON').setInputFiles(projectFile);
  await expect(desk).toBeHidden();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const rack = page.getByRole('region', { name: 'Multitrack studio' });
  await rack.getByRole('button', { name: 'Arrange', exact: true }).click();
  const output = page.locator('.studio-exports');
  await output.locator('summary').click();
  await output.getByLabel('WAV precision').selectOption('pcm24');
  await output.getByLabel('Effects tail').selectOption('2');
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 90000 }),
    output.getByRole('button', { name: 'Render WAV', exact: true }).click(),
  ]);
  const wavPath = info.outputPath('Tidal-Thread-24bit.wav');
  await download.saveAs(wavPath);
  await dismissWavReceipt(page, download.suggestedFilename());
  const bytes = await readFile(wavPath);
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.readUInt16LE(22)).toBe(2);
  expect(bytes.readUInt16LE(34)).toBe(24);
  const rate = bytes.readUInt32LE(24),
    frames = bytes.readUInt32LE(40) / 6;
  expect(frames).toBe(Math.ceil(((48 * 60) / 106 + 2) * rate));
  expect(bytes.length).toBe(44 + frames * 6);
  function level(from: number, to: number) {
    let sum = 0,
      side = 0,
      peak = 0;
    for (let frame = from; frame < to; frame++) {
      const offset = 44 + frame * 6;
      const l = bytes.readIntLE(offset, 3) / 8388608,
        r = bytes.readIntLE(offset + 3, 3) / 8388608;
      sum += (l * l + r * r) / 2;
      side += ((l - r) / 2) ** 2;
      peak = Math.max(peak, Math.abs(l), Math.abs(r));
    }
    return { rms: Math.sqrt(sum / (to - from)), sideRms: Math.sqrt(side / (to - from)), peak };
  }
  const barFrames = ((4 * 60) / 106) * rate;
  const sections = studio.scenes.map((s, i) => ({
    name: s.name,
    ...level(Math.floor(i * 2 * barFrames), Math.floor((i + 1) * 2 * barFrames)),
  }));
  for (const section of sections) {
    expect(section.rms).toBeGreaterThan(0.01);
    expect(section.peak).toBeLessThan(0.985);
    expect(section.sideRms).toBeGreaterThan(0.0005);
  }
  expect(sections[2].rms).toBeGreaterThan(sections[3].rms * 1.08);
  const evidence = {
    sampleRate: rate,
    frames,
    seconds: frames / rate,
    channels: 2,
    bits: 24,
    sections,
    whole: level(0, frames),
  };
  await writeFile(
    info.outputPath('Tidal-Thread-measurements.json'),
    JSON.stringify(evidence, null, 2) + '\n',
  );
  console.info('Tidal Thread arrangement measurements', evidence);
});
