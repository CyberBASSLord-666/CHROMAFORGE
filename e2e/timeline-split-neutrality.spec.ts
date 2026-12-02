import { expect, test, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { dismissWavReceipt } from './wav-receipt';

const rate = 44100;
const frames = 2 * rate;
const scale = 2 ** 23;

// Each input uses two independent tones. Both channels are near a crest at the
// chosen edit beats; the silent endpoints isolate the change at the interior cut.
function signal(track: number) {
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(36 + frames * 6, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 6, 28);
  header.writeUInt16LE(6, 32);
  header.writeUInt16LE(24, 34);
  header.write('data', 36);
  header.writeUInt32LE(frames * 6, 40);
  const data = Buffer.alloc(frames * 6);
  for (let i = 512; i < frames - 512; i++) {
    const angle = (2 * Math.PI * i) / rate;
    for (let channel = 0; channel < 2; channel++) {
      const note = 200 + 125 * track + 75 * channel;
      const sample =
        (0.26 - track * 0.12) * Math.cos(note * angle + channel * 0.6) +
        0.072 * Math.sin((note + 183.5) * angle + channel + track * 0.4);
      data.writeIntLE(Math.round(sample * scale), 6 * i + channel * 3, 3);
    }
  }
  return Buffer.concat([header, data]);
}

async function exportFloat(page: Page) {
  const panel = page.getByRole('region', { name: 'Timeline export' });
  await panel.getByLabel('Timeline mix WAV precision').selectOption('float32');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: 'Export timeline WAV', exact: true }).click(),
  ]);
  await dismissWavReceipt(page, file.suggestedFilename());
  const bytes = await readFile((await file.path())!);
  expect(bytes.readUInt16LE(20)).toBe(3);
  expect(bytes.readUInt16LE(22)).toBe(2);
  expect(bytes.readUInt32LE(24)).toBe(rate);
  expect(bytes.readUInt16LE(34)).toBe(32);
  expect(bytes.readUInt32LE(46)).toBe(frames);
  expect(bytes.length).toBe(58 + frames * 8);
  return bytes;
}

for (const linked of [false, true]) {
  const mode = linked ? 'anchored-linked' : 'natural';
  test(
    'same-material split is sample-identical in the float Timeline mix: ' + mode,
    async ({ page }, info) => {
      await page.goto('./?workspace=legacy');
      await page.getByRole('button', { name: 'Timeline', exact: true }).click();
      const editor = page.getByRole('region', { name: 'Timeline editor' });
      const recorder = page.getByRole('region', { name: 'Timeline take recorder' });
      const button = (name: string) => editor.getByRole('button', { name, exact: true });
      const field = (name: string) => editor.getByLabel(name, { exact: true });
      await page.getByText('Session & track settings', { exact: true }).click();
      await page.getByLabel('Session length in beats').fill('4');
      await page.getByRole('button', { name: 'Set length', exact: true }).click();
      const sources: Buffer[] = [];
      for (let i = 0; i < (linked ? 2 : 1); i++) {
        if (i) await button('Add audio track').click();
        const wav = signal(i),
          name = 'source-' + i + '.wav';
        sources.push(wav);
        await writeFile(info.outputPath(name), wav);
        await recorder
          .getByLabel('Import timeline audio file')
          .setInputFiles({ name, mimeType: 'audio/wav', buffer: wav });
        await expect(recorder.getByRole('status')).toContainText(name + ' added at beat 0.00');
        if (linked) {
          if (!(await field('Take-relative beat').isVisible()))
            await editor.locator('summary').filter({ hasText: 'Warp markers' }).click();
          await field('Take-relative beat').fill('1.36');
          await field('Source seconds').fill('0.68');
          await button('Add warp marker').click();
          await expect(field('Warp marker').locator('option:checked')).toHaveText(
            'Beat 1.36 · 0.68 s',
          );
          await expect(field('Warp marker').locator('option')).toHaveCount(4); // three anchors + New
        }
      }
      if (linked) {
        await editor.locator('summary').filter({ hasText: 'Linked comping' }).click();
        await editor.getByLabel('Comp group name').fill('Stereo pair');
        await editor
          .getByRole('group', { name: /Link tracks with/ })
          .getByRole('checkbox')
          .check();
        await button('Link selected tracks').click();
        await expect(editor.getByText('Stereo pair', { exact: true }).first()).toBeVisible();
      }
      const before = await exportFloat(page);
      const cut = linked ? 2.72 : 1.36;
      await field('Cursor beat').fill(String(cut));
      await button('Seek').click();
      await button('Split at cursor').click();
      // Inspect every linked track so a no-op edit cannot pass by merely rendering twice.
      const trackSelect = field('Timeline track');
      const ids = await trackSelect
        .locator('option')
        .evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value));
      expect(ids).toHaveLength(sources.length);
      for (const id of ids) {
        await trackSelect.selectOption(id);
        await expect(field('Comp section').locator('option')).toHaveCount(2);
      }
      const after = await exportFloat(page);
      await writeFile(info.outputPath(mode + '-unsplit.wav'), before);
      await writeFile(info.outputPath(mode + '-split.wav'), after);
      let sourceErrors = 0;
      for (let i = 0; i < frames * 2; i++) {
        const value = sources.reduce((sum, wav) => sum + wav.readIntLE(44 + 3 * i, 3) / scale, 0);
        if (before.readFloatLE(58 + 4 * i) !== Math.fround(value)) sourceErrors++;
      }
      expect(sourceErrors, 'Unsplit stereo mix against independently summed PCM24 inputs').toBe(0);
      const cutFrame = Math.round((cut / 2) * rate);
      for (const i of [cutFrame - 1, cutFrame, cutFrame + 1])
        for (const ch of [0, 1])
          expect(Math.abs(after.readFloatLE(58 + 8 * i + ch * 4))).toBeGreaterThan(0.1);
      expect(after.equals(before), 'Complete downloaded WAV, including the RIFF header').toBe(true);
    },
  );
}
