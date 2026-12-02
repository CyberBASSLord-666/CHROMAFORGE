import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { installSimulatedInput } from './sim-midi-input';
import { dismissWavReceipt } from './wav-receipt';

test('build a MIDI graph on a phone, audition it, write a phrase, download its WAV and recover the project device', async ({ page, browser }, info) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./?workspace=legacy');
  const workshop = page.locator('details.device-workshop');
  await workshop.locator(':scope > summary').click();
  const action = (name: string) => workshop.getByRole('button', { name, exact: true });
  await action('Preview output').click();
  await expect(workshop.getByLabel('Device result')).toContainText('12 output notes');
  await action('Listen to output').click();
  await expect(action('Stop preview')).toBeVisible();
  await action('Stop preview').click();
  await action('Apply to phrase').click();
  await workshop.getByLabel('Choose MIDI device').selectOption('factory:answering-fifths');
  await workshop.locator('.dw-node').first().locator('summary').click();
  await workshop.getByLabel('Semitones').fill('5');
  await workshop.getByLabel('Semitones').press('Enter');
  await workshop.getByLabel('Device name').fill('Afterimage');
  await action('Save device to project').click();
  await action('Preview output').click();
  await expect(workshop.getByLabel('Device result')).toContainText('24 output notes');
  await action('Apply to phrase').click();
  await action('Undo phrase edit').click();
  await action('Preview output').click();
  await expect(workshop.getByLabel('Device result')).toContainText('24 output notes');
  await action('Apply to phrase').click();
  const [device] = await Promise.all([page.waitForEvent('download'), action('Download device').click()]);
  const deviceBytes = await readFile((await device.path())!);
  const program = JSON.parse(deviceBytes.toString());
  expect(program.name).toBe('Afterimage');
  expect(program.nodes[0].semitones).toBe(5);
  // No page-wide sideways scrolling is required when controls and the graph are open.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await button('Record WAV').click();
  await page.getByRole('group', { name: 'Phrase transport' }).getByRole('button', { name: 'Play phrase' }).click();
  await page.waitForTimeout(750);
  await page.getByRole('group', { name: 'Phrase transport' }).getByRole('button', { name: 'Stop phrase' }).click();
  const [take] = await Promise.all([page.waitForEvent('download'), button('Finish WAV').click()]);
  const wav = await readFile((await take.path())!);
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.readUInt16LE(34)).toBe(16);
  const channels = wav.readUInt16LE(22), sampleRate = wav.readUInt32LE(24);
  const frames = (wav.length - 44) / (2 * channels);
  let squares = 0, peak = 0;
  for (let i = 44; i < wav.length; i += 2) {
    const sample = wav.readInt16LE(i) / 32768;
    squares += sample ** 2;
    peak = Math.max(peak, Math.abs(sample));
  }
  const rms = Math.sqrt(squares / (frames * channels));
  expect(channels).toBe(2);
  expect(rms).toBeGreaterThan(0.0005);
  await take.saveAs(info.outputPath('device-workshop-performance.wav'));
  await writeFile(info.outputPath('device-workshop-audio.json'), JSON.stringify({
    channels, sampleRate, frames, rms, peak, sampleFormat: 'signed PCM 16',
    generatedNotes: 12, notesAfterProcessing: 24,
  }, null, 2));
  await dismissWavReceipt(page, take.suggestedFilename());
  await button('Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  const [saved] = await Promise.all([page.waitForEvent('download'), desk.getByRole('button', { name: 'Export JSON', exact: true }).click()]);
  const path = info.outputPath('device-song.chromaforge.json');
  await saved.saveAs(path);
  const doc = JSON.parse(await readFile(path, 'utf8'));
  expect(doc.midiDevices).toEqual([program]);
  expect(doc.phrase.layers[0].events.filter((i: { event: { type: string } }) => i.event.type === 'noteOn')).toHaveLength(24);
  const context = await browser.newContext({ viewport: { width: 320, height: 700 } });
  try {
    const fresh = await context.newPage();
    await fresh.goto(page.url());
    await fresh.getByRole('button', { name: 'Project', exact: true }).click();
    await fresh.getByLabel('Import project JSON').setInputFiles(path);
    await expect(fresh.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
    const restored = fresh.locator('details.device-workshop');
    await restored.locator(':scope > summary').click();
    await restored.getByLabel('Choose MIDI device').selectOption({ label: 'Afterimage' });
    await expect(restored.getByLabel('Device name')).toHaveValue('Afterimage');
    await restored.getByRole('button', { name: 'Preview output' }).click();
    await expect(restored.getByLabel('Device result')).toContainText('48 output notes');
  } finally { await context.close(); }
});

test('a device plays live from a named MIDI input, survives project transfer and releases both harmony voices', async ({ page, browser }, info) => {
  await installSimulatedInput(page, 'Workshop USB controller');
  await page.goto('./?workspace=legacy');
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await b('Start audio').click();
  await b('Connect MIDI').click();
  const midi = page.getByRole('dialog', { name: 'MIDI connections' });
  await expect(midi.getByLabel('Input device')).toHaveValue('test:keyboard');
  await midi.getByRole('button', { name: 'Close dialog' }).click();
  const ws = page.locator('details.device-workshop');
  await ws.locator(':scope > summary').click();
  await ws.getByLabel('Choose MIDI device').selectOption('factory:live-harmony');
  await ws.locator('.dw-live summary').click();
  await ws.getByRole('button', { name: 'Enable this live device' }).click();
  await expect(ws.getByLabel('Active live MIDI device')).toHaveText('Live device · Prism Harmony');
  await page.evaluate(() => window.chromaforgeTestMidi.message([0x90, 60, 105]));
  await expect(page.getByTestId('synth-voice-count')).toHaveText(/2 voices/);
  await page.evaluate(() => {
    window.chromaforgeTestMidi.message([0xb0, 64, 127]);
    window.chromaforgeTestMidi.message([0x80, 60, 0]);
  });
  await expect(page.getByTestId('synth-voice-count')).toHaveText(/2 voices/);
  await page.evaluate(() => window.chromaforgeTestMidi.message([0xb0, 64, 0]));
  await expect(page.getByTestId('synth-voice-count')).toHaveText(/0 voices/);
  await b('Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  const [save] = await Promise.all([page.waitForEvent('download'), desk.getByRole('button', { name: 'Export JSON', exact: true }).click()]);
  const path = info.outputPath('live-device.chromaforge.json');
  await save.saveAs(path);
  const doc = JSON.parse(await readFile(path, 'utf8'));
  expect(doc.liveMidiDevice).toBe(doc.midiDevices[0].id);
  const context = await browser.newContext();
  try {
    const fresh = await context.newPage();
    await fresh.goto(page.url());
    await fresh.getByRole('button', { name: 'Project', exact: true }).click();
    await fresh.getByLabel('Import project JSON').setInputFiles(path);
    await expect(fresh.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
    const restored = fresh.locator('details.device-workshop');
    await restored.locator(':scope > summary').click();
    await restored.locator('.dw-live > summary').click();
    await expect(restored.getByLabel('Active live MIDI device')).toHaveText('Live device · Prism Harmony');
    await fresh.getByRole('button', { name: 'Start audio', exact: true }).click();
    await fresh.keyboard.down('a');
    await expect(fresh.getByTestId('synth-voice-count')).toHaveText(/2 voices/);
    await fresh.keyboard.up('a');
    await restored.getByRole('button', { name: 'Turn off live device' }).click();
    await fresh.keyboard.down('a');
    await expect(fresh.getByTestId('synth-voice-count')).toHaveText(/1 voice/);
    await fresh.keyboard.up('a');
    await expect(fresh.getByTestId('synth-voice-count')).toHaveText(/0 voices/);
  } finally { await context.close(); }
});
