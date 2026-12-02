import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { encodeWav } from '../src/audio/wav';

async function wav(name: string, level: number, frames = 22050) {
  const stereo = new Float32Array(frames * 2);
  stereo[4096] = level;
  const source = encodeWav([stereo.buffer], 44100, 'float32');
  return { name, mimeType: 'audio/wav', buffer: Buffer.from(await source.arrayBuffer()) };
}

test('places aligned desktop stems at the cursor in a single undoable edit and exports their original float WAVs', async ({ page }, info) => {
  const names = ['01 Drums', '02 Bass', '03 Other', '04 Vocals'];
  const files = await Promise.all(names.map((name, i) => wav(name + '.wav', (i + 1) * 0.31)));
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await page.getByLabel('Cursor beat', { exact: true }).fill('4');
  await page.getByRole('button', { name: 'Seek', exact: true }).click();
  await page.getByText('Import aligned WAV stems', { exact: true }).click();
  const panel = page.locator('details.aligned-stems');
  const choose = panel.getByLabel('Choose aligned WAV stems');
  const tracks = page.getByRole('combobox', { name: 'Timeline track', exact: true });
  await choose.setInputFiles([files[0], await wav('Misaligned.wav', 0.4, 22049)]);
  await expect(panel.getByRole('status')).toContainText('Misaligned.wav');
  await expect(tracks.locator('option')).toHaveText(['No tracks yet']);
  await choose.setInputFiles([...files].reverse());
  await expect(panel.getByRole('status')).toContainText('Added 4 tracks at beat 4.00');
  await expect(tracks.locator('option')).toHaveText(names);
  await page.getByRole('button', { name: 'Undo timeline edit' }).click();
  await expect(tracks.locator('option')).toHaveText(['No tracks yet']);
  await page.getByRole('button', { name: 'Redo timeline edit' }).click();
  await expect(tracks.locator('option')).toHaveText(names);
  await panel.getByText('Separate one recording on your computer', { exact: true }).click();
  await expect(panel.getByRole('link', { name: 'Download stem separation guide' })).toHaveAttribute('download', 'STEM-SEPARATION.md');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const save = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export project bundle' }).click();
  const output = info.outputPath('aligned.chromaforge');
  await (await save).saveAs(output);
  const pack = unzipSync(await readFile(output));
  const project = JSON.parse(new TextDecoder().decode(pack['project.json']));
  expect(project.timeline.tracks.map((track: { takes: { startBeat: number }[] }) => track.takes[0].startBeat)).toEqual([4, 4, 4, 4]);
  for (const file of files) {
    const id = createHash('sha256').update(file.buffer).digest('hex');
    expect(Buffer.from(pack['audio/' + id + '.wav']).equals(file.buffer)).toBe(true);
  }
});
