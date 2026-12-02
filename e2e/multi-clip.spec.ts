import { test, expect, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { dismissWavReceipt } from './wav-receipt';

const rate = 44100;
const frames = rate * 2;
function channelWav(channel: number) {
  const wave = Buffer.alloc(44 + frames * 4);
  wave.write('RIFF');
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(2, 22);
  wave.writeUInt32LE(rate, 24);
  wave.writeUInt32LE(rate * 4, 28);
  wave.writeUInt16LE(4, 32);
  wave.writeUInt16LE(16, 34);
  wave.write('data', 36);
  wave.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++)
    wave.writeInt16LE(
      Math.round(4300 * Math.sin((2 * Math.PI * (132 + channel * 150) * i) / rate)),
      44 + i * 4 + channel * 2,
    );
  return wave;
}
async function render(page: Page) {
  await page.getByLabel('Timeline mix WAV precision').selectOption('float32');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export timeline WAV', exact: true }).click(),
  ]);
  const wav = await readFile((await file.path())!);
  await dismissWavReceipt(page, file.suggestedFilename());
  return wav;
}
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');

test('two selected audio clips on different tracks change together, retain an unselected clip, undo in one edit and reopen with exact WAV output', async ({
  page,
  browser,
  baseURL,
}, info) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('./?workspace=legacy');
  const openTimeline = (p: Page) =>
    p
      .getByRole('navigation', { name: 'Workspace views' })
      .getByRole('button', { name: 'Timeline', exact: true })
      .click();
  await openTimeline(page);
  await page.getByText('Session & track settings', { exact: true }).click();
  await page.getByLabel('Session length in beats').fill('4');
  await page.getByRole('button', { name: 'Set length', exact: true }).click();
  const recorder = page.getByRole('region', { name: 'Timeline take recorder' });
  async function importTrack(i: number) {
    await recorder.getByLabel('Import timeline audio file').setInputFiles({
      name: i ? 'Answer.wav' : 'Call.wav',
      mimeType: 'audio/wav',
      buffer: channelWav(i),
    });
    await expect(recorder.getByRole('status')).toContainText('added at beat');
    await expect(
      page.getByLabel('Take lane', { exact: true }).locator('option:checked'),
    ).toContainText(i ? 'Answer.wav' : 'Call.wav');
  }
  await importTrack(0);
  // An existing shaped envelope must survive proportional scaling.
  const envelope = page.locator('details.tl-clip-volume');
  await envelope.locator('summary').click();
  for (const [i, pct] of [
    [0, 60],
    [1, 110],
  ]) {
    if (i) await envelope.getByRole('button', { name: 'New volume point' }).click();
    await envelope.getByLabel('Volume source seconds').fill(String(i));
    await envelope.getByLabel('Clip volume (%)').fill(String(pct));
    await envelope.getByRole('button', { name: 'Add volume point' }).click();
  }
  await page.getByLabel('Cursor beat', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'Seek', exact: true }).click();
  await page.getByRole('button', { name: 'Split at cursor', exact: true }).click();
  await page.getByLabel('Cursor beat', { exact: true }).fill('0');
  await page.getByRole('button', { name: 'Seek', exact: true }).click();
  await page.getByRole('button', { name: 'Add audio track', exact: true }).click();
  await importTrack(1);
  const original = await render(page);
  const batch = page.locator('details.tl-multi-clip');
  await batch.locator('summary').click();
  const from = batch.getByRole('combobox', { name: 'Choose clips from track', exact: true });
  await from.selectOption({ index: 0 });
  await batch.getByRole('checkbox', { name: /Clip 1 · Call/ }).check();
  await from.selectOption({ index: 1 });
  await batch.getByRole('button', { name: 'Select all on this track' }).click();
  await expect(batch.locator('summary')).toContainText('2 clips on 2 tracks');
  await batch.getByLabel('Level multiplier (%)').fill('50');
  await batch.getByRole('button', { name: 'Apply to selected clips' }).click();
  await expect(batch.getByRole('status')).toHaveText('Updated 2 clips on 2 tracks.');
  const quiet = await render(page);
  expect(quiet.readUInt16LE(20)).toBe(3);
  expect(quiet.length).toBe(58 + frames * 8);
  let peakRelativeError = 0;
  for (let i = 400; i < frames - 400; i++) {
    if (Math.abs(i - rate) < 400) continue;
    for (let ch = 0; ch < 2; ch++) {
      const pos = 58 + i * 8 + ch * 4;
      const multiplier = ch === 1 || i < rate ? 0.5 : 1;
      peakRelativeError = Math.max(
        peakRelativeError,
        Math.abs(quiet.readFloatLE(pos) - original.readFloatLE(pos) * multiplier),
      );
    }
  }
  expect(peakRelativeError).toBeLessThan(1e-7);
  await page.getByRole('button', { name: 'Undo timeline edit', exact: true }).click();
  expect((await render(page)).equals(original)).toBe(true);
  await page.getByRole('button', { name: 'Redo timeline edit', exact: true }).click();
  expect((await render(page)).equals(quiet)).toBe(true);
  await batch.getByRole('combobox', { name: 'Change selected clips', exact: true }).selectOption('fades');
  await batch.getByLabel('Fade in (ms)').fill('1800');
  await batch.getByLabel('Fade out (ms)').fill('300');
  await batch.getByRole('button', { name: 'Apply to selected clips' }).click();
  await expect(batch.getByRole('status')).toContainText('Shorten the fades');
  await batch.getByLabel('Fade in (ms)').fill('250');
  await batch.getByLabel('Fade out (ms)').fill('500');
  await batch.getByRole('button', { name: 'Apply to selected clips' }).click();
  await expect(batch.getByRole('status')).toHaveText('Updated 2 clips on 2 tracks.');
  const faded = await render(page);
  let fadeError = 0;
  for (let ch = 0; ch < 2; ch++) {
    const length = ch === 0 ? 1 : 2;
    for (let i = 500; i < length * rate - 500; i++) {
      const sample =
        Math.round(4300 * Math.sin((2 * Math.PI * (132 + ch * 150) * i) / rate)) / 32768;
      const expected = sample * Math.min(1, i / (rate * 0.25), (length - i / rate) / 0.5);
      fadeError = Math.max(fadeError, Math.abs(faded.readFloatLE(58 + i * 8 + ch * 4) - expected));
    }
  }
  expect(fadeError).toBeLessThan(1e-7);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [portable] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export project bundle' }).click(),
  ]);
  const bytes = await readFile((await portable.path())!);
  const project = JSON.parse(Buffer.from(unzipSync(bytes)['project.json']).toString());
  expect(
    project.timeline.tracks[0].sections[0].volumeEnvelope.map((p: { gain: number }) => p.gain),
  ).toEqual([0, 1, 1, 0]);
  expect(
    project.timeline.tracks[0].sections[1].volumeEnvelope.map((p: { gain: number }) => p.gain),
  ).toEqual([0.6, 1.1]);
  const fresh = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    const p = await fresh.newPage();
    await p.goto('./?workspace=legacy');
    await p.getByRole('button', { name: 'Project', exact: true }).click();
    await p.getByLabel('Import portable project bundle').setInputFiles({
      name: 'Batch.chromaforge',
      mimeType: 'application/octet-stream',
      buffer: bytes,
    });
    await expect(p.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
    await openTimeline(p);
    expect((await render(p)).equals(faded)).toBe(true);
  } finally {
    await fresh.close();
  }
  await writeFile(info.outputPath('selected-clip-fades.wav'), faded);
  await writeFile(
    info.outputPath('selected-clip-gain.json'),
    JSON.stringify(
      {
        rate,
        frames,
        peakRelativeError,
        fadeError,
        original: hash(original),
        scaled: hash(quiet),
        fadedAndReopened: hash(faded),
      },
      null,
      2,
    ),
  );
});
