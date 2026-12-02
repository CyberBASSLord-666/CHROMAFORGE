import { dismissWavReceipt } from './wav-receipt';
import { installSimulatedInput } from './sim-midi-input';
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

function loop() {
  const rate = 22050,
    wav = Buffer.alloc(44 + rate * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(rate * 2, 40);
  for (const [j, start] of [0, 0.21, 0.5, 0.77].entries())
    for (let i = 0; i < rate * 0.12; i++) {
      const v =
        Math.sin((2 * Math.PI * [220, 330, 440, 550][j] * i) / rate) * 0.55 * Math.min(1, i / 12);
      wav.writeInt16LE(Math.round(v * 32767), 44 + 2 * (Math.round(start * rate) + i));
    }
  return wav;
}
test('a user loop becomes a playable transient kit with editable cuts, a saved step pattern and matching rendered PCM', async ({
  page,
}) => {
  await installSimulatedInput(page);
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    (window as any).__padOffsets = [];
    AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0, duration?: number) {
      if (this.buffer && Math.abs(this.buffer.duration - 1) < 0.001)
        (window as any).__padOffsets.push(offset);
      return duration === undefined
        ? start.call(this, when, offset)
        : start.call(this, when, offset, duration);
    };
  });
  await page.goto('/?workspace=legacy');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Connect MIDI').click();
  const midiPanel = page.getByRole('dialog', { name: 'MIDI connections' });
  await expect(midiPanel.getByLabel('Input device')).toHaveValue('test:keyboard');
  await midiPanel.getByRole('button', { name: 'Close dialog' }).click();
  await button('Studio').click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await studio.getByLabel('New track type').selectOption('sample');
  await button('Add track').click();
  await studio
    .locator('.studio-sample input[type=file]')
    .setInputFiles({ name: 'Four tones.wav', mimeType: 'audio/wav', buffer: loop() });
  await button('Find transients').click();
  const kit = studio.getByRole('region', { name: 'Sample slice instrument' });
  await expect(kit.getByRole('button', { name: /Play slice pad / })).toHaveCount(4);
  await button('Play slice pad 3').click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__padOffsets.at(-1)))
    .toBeCloseTo(0.5, 1);
  const boundary = kit.getByLabel('Selected pad start (%)');
  await boundary.fill('49');
  await boundary.press('Enter');
  await kit.getByRole('button', { name: /^Slice step 1,/ }).click();
  await expect(
    kit.getByRole('button', { name: 'Slice step 1, pad 3, velocity 104' }),
  ).toBeVisible();
  await button('Play slice pad 4').focus();
  await page.keyboard.press('4');
  await expect
    .poll(() => page.evaluate(() => (window as any).__padOffsets.at(-1)))
    .toBeCloseTo(0.77, 1);
  await button('Arm MIDI slice pads').click();
  await expect(button('Disarm MIDI slice pads')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => {
    window.chromaforgeTestMidi.message([0x90, 37, 91]);
    window.chromaforgeTestMidi.message([0x80, 37, 0]);
  });
  await expect
    .poll(() => page.evaluate(() => (window as any).__padOffsets.at(-1)))
    .toBeCloseTo(0.21, 1);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(button('Arm MIDI slice pads')).toHaveAttribute('aria-pressed', 'false');
  await button('Play slice pad 3').click();
  page.once('dialog', (notice) => notice.accept());
  await button('Use selected pad as one-shot').click();
  await expect(kit.getByRole('button', { name: /Play slice pad / })).toHaveCount(0);
  await expect(studio.getByLabel('Trim start (%)')).toHaveValue('49');
  await button('Undo Studio edit').click();
  await expect(
    kit.getByRole('button', { name: 'Slice step 1, pad 3, velocity 104' }),
  ).toBeVisible();
  await button('Add to arrangement').click();
  await button('Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  const download = page.waitForEvent('download');
  await desk.getByRole('button', { name: 'Export JSON' }).click();
  const json = await readFile((await (await download).path())!, 'utf8');
  const project = JSON.parse(json),
    clip = Object.values(project.studio.tracks[0].clips)[0] as any;
  expect(clip.slices.starts[2]).toBe(0.49);
  expect(clip.slices.steps[0]).toEqual({ pad: 2, velocity: 104 });
  await page.reload();
  await button('Project').click();
  await desk.getByLabel('Import project JSON').setInputFiles({
    name: 'Saved slicer.json',
    mimeType: 'application/json',
    buffer: Buffer.from(json),
  });
  await expect(desk).toHaveCount(0);
  await button('Studio').click();
  await expect(
    kit.getByRole('button', { name: 'Slice step 1, pad 3, velocity 104' }),
  ).toBeVisible();
  await button('Arrange').click();
  const exports = page.locator('.studio-exports');
  await exports.locator('summary').click();
  await exports.getByLabel('Effects tail').selectOption('0');
  const rendered = page.waitForEvent('download');
  await exports.getByRole('button', { name: 'Render WAV', exact: true }).click();
  const mixDownload = await rendered;
  const wav = await readFile((await mixDownload.path())!);
  const rate = wav.readUInt32LE(24),
    bpm = project.phrase.bpm;
  function measure(t: number) {
    const first = Math.ceil((t + 0.04) * rate),
      len = Math.floor(0.055 * rate);
    let up = 0,
      sum = 0,
      prior = 0;
    for (let i = first; i < first + len; i++) {
      const value = wav.readInt16LE(44 + 4 * i) / 32768;
      if (prior <= 0 && value > 0) up++;
      sum += value * value;
      prior = value;
    }
    return { hz: (up * rate) / len, rms: Math.sqrt(sum / len) };
  }
  for (const [beat, hz] of [
    [0, 440],
    [1, 330],
    [2, 440],
    [3, 550],
    [4, 440],
  ]) {
    const { hz: heard, rms } = measure((beat * 60) / bpm);
    expect(rms).toBeGreaterThan(0.01);
    expect(Math.abs(hz - heard)).toBeLessThan(30);
  }
  expect(measure((0.5 * 60) / bpm).rms).toBeLessThan(0.0001);
  await dismissWavReceipt(page, mixDownload.suggestedFilename());
  await exports.getByLabel('File to export').selectOption('track');
  const stemDownload = page.waitForEvent('download');
  await exports.getByRole('button', { name: 'Render WAV', exact: true }).click();
  const stem = await readFile((await (await stemDownload).path())!);
  expect(stem.readUInt16LE(20)).toBe(3);
  expect(stem.readUInt16LE(34)).toBe(32);
  const data=stem.indexOf(Buffer.from('data'),36)+8;
  expect(data).toBeGreaterThan(43);
  expect((stem.length-data)/8).toBe((wav.length-44)/4);
  const start = Math.round(0.04 * rate),
    end = Math.round(0.1 * rate);
  let stemEnergy = 0;
  for (let i = start; i < end; i++) stemEnergy += Math.abs(stem.readFloatLE(data + 8 * i));
  expect(stemEnergy / (end - start)).toBeGreaterThan(0.01);
});
