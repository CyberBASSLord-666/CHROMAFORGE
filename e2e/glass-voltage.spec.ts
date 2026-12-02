import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { readMidi } from '../src/composer/midiImport';
import { dismissWavReceipt } from './wav-receipt';
function verifyScore(bytes: Buffer) {
  const score = readMidi(bytes);
  expect(score.ppq).toBe(960);
  expect(score.beats).toBe(45);
  expect(score.meters.map((m) => [m.beat, m.numerator, m.denominator])).toEqual([
    [0, 4, 4],
    [16, 7, 8],
    [30, 5, 4],
  ]);
  expect(score.tempos.map((m) => [m.beat, Math.round(m.bpm)])).toEqual([
    [0, 112],
    [16, 132],
    [30, 90],
  ]);
  const part = score.parts.find((p) => p.name.includes('Arc Ribbon'));
  expect(part).toBeDefined();
  const held = part!.messages.filter(
    (m) => m.a === 76 && m.beat >= 29.5 && m.beat <= 34.5 && (m.kind === 8 || m.kind === 9),
  );
  expect(held.map((m) => [m.beat, m.kind === 9 && m.b > 0 ? 'attack' : 'release'])).toEqual([
    [29.5, 'attack'],
    [34.5, 'release'],
  ]);
}
test('Glass Voltage plays its three meters, preserves its cross-scene held note in MIDI, and bounces to the score duration', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Studio').click();
  await button('Import MIDI song').click();
  const modal = page.getByRole('dialog', { name: 'Import MIDI song' });
  await expect(modal.getByLabel('Example song', { exact: true })).toHaveValue(
    'midnight-switchboard',
  );
  await modal.getByLabel('Example song', { exact: true }).selectOption('glass-voltage');
  await modal.getByRole('button', { name: 'Try example song' }).click();
  await expect(modal.getByRole('heading', { name: 'Glass Voltage.mid' })).toBeVisible();
  await expect(modal.getByRole('checkbox', { checked: true })).toHaveCount(4);
  await modal.getByText('Supported MIDI files and example', { exact: true }).click();
  const original = page.waitForEvent('download');
  await modal.getByRole('link', { name: 'Download example MIDI' }).click();
  const asset = await original,
    source = await readFile((await asset.path())!);
  expect(asset.suggestedFilename()).toBe('Glass Voltage.mid');
  expect(source).toEqual(
    await readFile(new URL('../public/examples/glass-voltage.mid', import.meta.url)),
  );
  verifyScore(source);
  await modal.getByRole('button', { name: 'Import selected tracks' }).click();
  await button('Play Studio arrangement').click();
  await expect(button('Stop Studio playback')).toBeVisible();
  await page.waitForTimeout(300);
  await button('Stop Studio playback').click();
  const exports = page.locator('.studio-exports');
  await exports.locator('summary').click();
  await exports.getByLabel('Effects tail').selectOption('0');
  const wav = page.waitForEvent('download');
  await exports.getByRole('button', { name: 'Render WAV', exact: true }).click();
  const f = await wav,
    bytes = await readFile((await f.path())!);
  const expectedSeconds = 16 * 0.535714 + 14 * 0.454545 + 15 * 0.666667;
  const frames = bytes.readUInt32LE(40) / 4;
  expect(Math.abs(frames / 44100 - expectedSeconds)).toBeLessThan(1 / 44100 + 0.000001);
  for (const sec of [1, 11, 17, 22]) {
    let sum = 0;
    for (let i = sec * 44100; i < (sec + 0.3) * 44100; i++) {
      const n = bytes.readInt16LE(44 + i * 4) / 32768;
      sum += n * n;
    }
    expect(Math.sqrt(sum / (0.3 * 44100))).toBeGreaterThan(0.005);
  }
  await dismissWavReceipt(page, f.suggestedFilename());
  await exports.getByLabel('File to export').selectOption('midi');
  const midi = page.waitForEvent('download');
  await exports.getByRole('button', { name: 'Export arrangement MIDI' }).click();
  verifyScore(await readFile((await (await midi).path())!));
});
