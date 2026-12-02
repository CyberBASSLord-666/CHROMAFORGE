import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import type { TimelineState } from '../src/timeline/model';

function tone(name: string, frequency: number) {
  const rate = 16000,
    frames = rate * 4,
    bytes = Buffer.alloc(44 + frames * 2);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++)
    bytes.writeInt16LE(
      Math.round(Math.sin((i * 2 * Math.PI * frequency) / rate) * 10000),
      44 + i * 2,
    );
  return { name, mimeType: 'audio/wav', buffer: bytes };
}
async function importTone(page: Page, name: string, freq: number) {
  const rec = page.getByRole('region', { name: 'Timeline take recorder' });
  await rec.getByLabel('Import timeline audio file').setInputFiles(tone(name, freq));
  await expect(rec.getByRole('status')).toContainText('added at beat');
  await expect(
    page.getByRole('button', { name: 'Select range on take ' + name, exact: true }),
  ).toBeVisible();
}
test('timeline edits retain source takes while comping, splitting, undoing, warping and exporting exact metadata', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await importTone(page, 'take-a.wav', 220);
  await importTone(page, 'take-b.wav', 440);
  const editor = page.getByRole('region', { name: 'Timeline editor' });
  const field = (name: string) => editor.getByLabel(name, { exact: true });
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  await field('Take lane').selectOption({ label: '1 · take-a.wav' });
  await field('Range start beat').fill('2');
  await field('Range end beat').fill('6');
  await button('Use take in range').click();
  await expect(field('Comp section').locator('option')).toHaveCount(3);
  await field('Cursor beat').fill('4');
  await button('Seek').click();
  await button('Split at cursor').click();
  await expect(field('Comp section').locator('option')).toHaveCount(4);
  await button('Undo timeline edit').click();
  await expect(field('Comp section').locator('option')).toHaveCount(3);
  await button('Redo timeline edit').click();
  await expect(field('Comp section').locator('option')).toHaveCount(4);
  await editor.locator('summary').filter({ hasText: 'Warp markers' }).click();
  await field('Take-relative beat').fill('3');
  await field('Source seconds').fill('2');
  await button('Add warp marker').click();
  await expect(field('Warp marker').locator('option:checked')).toHaveText('Beat 3 · 2 s');
  await editor.locator('summary').filter({ hasText: 'Tempo map' }).click();
  await button('New tempo point').click();
  await field('Tempo beat').fill('4');
  await field('Tempo BPM').fill('90');
  await button('Add tempo point').click();
  await expect(field('Tempo point').locator('option:checked')).toHaveText('Beat 4 · 90 BPM');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export project bundle', exact: true }).click(),
  ]);
  const archive = unzipSync(await readFile((await download.path())!));
  const doc = JSON.parse(Buffer.from(archive['project.json']).toString());
  const timeline: TimelineState = doc.timeline,
    track = timeline.tracks[0];
  expect(timeline.assets).toHaveLength(2);
  expect(track.takes).toHaveLength(2);
  expect(
    track.sections.map((c) => [
      track.takes.find((k) => k.id === c.takeId)?.name,
      c.startBeat,
      c.endBeat,
    ]),
  ).toEqual([
    ['take-b.wav', 0, 2],
    ['take-a.wav', 2, 4],
    ['take-a.wav', 4, 6],
    ['take-b.wav', 6, 8],
  ]);
  expect(track.takes[0].warp).toContainEqual({ beat: 3, second: 2 });
  expect(timeline.tempo).toContainEqual({ beat: 4, bpm: 90 });
});
test('waveform take-lane drag selects a snapped range and keyboard scrub moves by the displayed grid', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await importTone(page, 'line.wav', 330);
  const editor = page.getByRole('region', { name: 'Timeline editor' });
  const row = editor.getByRole('button', { name: 'Select range on take line.wav', exact: true });
  await editor.getByLabel('Timeline snap grid').selectOption('1');
  await row.scrollIntoViewIfNeeded();
  const box = (await row.boundingBox())!;
  await page.mouse.move(box.x + (box.width * 2) / 32, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + (box.width * 6) / 32, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(editor.getByLabel('Range start beat', { exact: true })).toHaveValue('2');
  await expect(editor.getByLabel('Range end beat', { exact: true })).toHaveValue('6');
  await editor.getByRole('button', { name: 'Use take in range', exact: true }).click();
  await row.focus();
  await row.press('Shift+ArrowRight');
  await expect(editor.getByLabel('Cursor beat', { exact: true })).toHaveValue('6');
  await editor.getByRole('button', { name: 'Add audio track' }).click();
  await expect(
    editor.getByLabel('Timeline track', { exact: true }).locator('option:checked'),
  ).toHaveText('Audio 2');
  await editor.getByRole('button', { name: 'Undo timeline edit' }).click();
  await expect(editor.getByLabel('Timeline track', { exact: true }).locator('option')).toHaveCount(
    1,
  );
});
