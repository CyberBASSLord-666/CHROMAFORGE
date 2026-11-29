import { test, expect } from '@playwright/test';
import { dismissWavReceipt } from './wav-receipt';
import { readFile } from 'node:fs/promises';

function tone(hz: number, seconds: number) {
  const rate = 16000, frames = rate * seconds;
  const wave = Buffer.alloc(44 + frames * 2);
  wave.write('RIFF');
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24);
  wave.writeUInt32LE(rate * 2, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write('data', 36);
  wave.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; ++i)
    wave.writeInt16LE(Math.round(10000 * Math.sin(2 * Math.PI * hz * i / rate)), 44 + 2 * i);
  return wave;
}

function crossings(wave: Buffer, from: number, seconds: number) {
  expect(wave.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wave.readUInt16LE(34)).toBe(16);
  const rate = wave.readUInt32LE(24), step = 2 * wave.readUInt16LE(22);
  let count = 0, prev = 0;
  for (let i = Math.round(rate * from); i < Math.round(rate * (from + seconds)); ++i) {
    const value = wave.readInt16LE(44 + i * step);
    if (value > 0 && prev <= 0) count++;
    prev = value;
  }
  return count / seconds;
}

test('punch-out closes the actual recorder and changes only the selected part of an exported take', async ({ page }, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      const ctx = new AudioContext();
      const dst = ctx.createMediaStreamDestination(), source = ctx.createOscillator(), level = ctx.createGain();
      source.frequency.value = 440;
      level.gain.value = 0.25;
      source.connect(level).connect(dst);
      source.start();
      await ctx.resume();
      return dst.stream;
    } });
  });
  await page.goto('./');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  const recorder = page.getByRole('region', { name: 'Timeline take recorder' });
  await recorder.getByLabel('Import timeline audio file').setInputFiles({ name: 'Original 220 Hz.wav', mimeType: 'audio/wav', buffer: tone(220, 2) });
  await expect(recorder.getByRole('status')).toContainText('added at beat');
  await recorder.getByText('Punch recording', { exact: true }).click();
  await recorder.getByLabel('Punch-in beat').fill('1');
  await recorder.getByLabel('Punch-out beat').fill('3');
  await recorder.getByRole('button', { name: 'Enable punch range' }).click();
  await recorder.getByRole('button', { name: 'Enable input' }).click();
  await recorder.getByRole('button', { name: 'Record take' }).click();
  await expect(recorder.getByRole('status')).toContainText('Punch-out reached.', { timeout: 15000 });
  const [download] = await Promise.all([page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export timeline WAV', exact: true }).click()]);
  const filename = info.outputPath('punched-stereo.wav');
  await download.saveAs(filename);
  const mixed = await readFile(filename);
  for (const [from, frequency] of [[0.1,220],[0.7,440],[1.65,220]]) {
    expect(Math.abs(crossings(mixed, from, 0.2) - frequency)).toBeLessThan(12);
  }
  await dismissWavReceipt(page, download.suggestedFilename());
  const sources = page.getByRole('combobox', { name: 'Original recording', exact: true });
  if (!await sources.isVisible()) await page.getByText('Project audio & storage', { exact: true }).click();
  await sources.selectOption({ label: await sources.locator('option').filter({ hasText: 'Mic take' }).innerText() });
  const [original] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download original WAV' }).click()]);
  const take = await readFile((await original.path())!);
  expect(take.readUInt32LE(40) / take.readUInt16LE(32)).toBe(take.readUInt32LE(24));
});
