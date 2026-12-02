import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { installSimulatedInput } from './sim-midi-input';
import { dismissWavReceipt } from './wav-receipt';

test('builds and prints a seeded pitch map and four-note chord, then records the same live device', async ({ page }, info) => {
  await installSimulatedInput(page, 'Pitch workshop controller');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./?workspace=legacy');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Start audio').click();
  await button('Connect MIDI').click();
  await page.getByRole('dialog', { name: 'MIDI connections' }).getByRole('button', { name: 'Close dialog' }).click();
  const workshop = page.locator('details.device-workshop');
  const action = (name: string) => workshop.getByRole('button', { name, exact: true });
  const processor = (name: string) => workshop.locator('.dw-node > summary > strong')
    .and(workshop.getByText(name, { exact: true }));
  await workshop.locator(':scope > summary').click();
  await action('Preview output').click();
  await action('Apply to phrase').click();
  await workshop.getByLabel('Choose MIDI device').selectOption('factory:dorian-drift');
  await processor('1 · Random pitch').click();
  await workshop.getByLabel('Pitch change chance (%)').fill('100');
  await workshop.getByLabel('Pitch change chance (%)').press('Enter');
  await workshop.getByLabel('Maximum shift (semitones)').fill('1');
  await workshop.getByLabel('Maximum shift (semitones)').press('Enter');
  await workshop.getByLabel('Shift direction').selectOption('up');
  await processor('2 · Scale and pitch map').click();
  await workshop.getByLabel('Root note').selectOption('0');
  await workshop.getByLabel('Pitch mapping').selectOption('Custom map');
  await workshop.getByLabel('Map D♭', { exact: true }).selectOption('4');
  await workshop.getByLabel('Map D', { exact: true }).selectOption('mute');
  await workshop.getByLabel('New processor').selectOption('chord');
  await action('Add processor').click();
  await processor('3 · Chord harmonizer').click();
  await workshop.getByLabel('Chord shape').selectOption('Minor seventh');
  await expect(workshop.getByLabel('Intervals in semitones')).toHaveValue('0 3 7 10');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await action('Preview output').click();
  await expect(workshop.getByLabel('Device result')).toContainText('48 output notes');
  await action('Apply to phrase').click();
  await workshop.locator('.dw-live > summary').click();
  await action('Enable this live device').click();
  await expect(workshop.getByLabel('Active live MIDI device')).toContainText('Dorian Drift');

  const send = (bytes: number[]) => page.evaluate(bytes => window.chromaforgeTestMidi.message(bytes), bytes);
  await button('Record WAV').click();
  await send([0x90, 60, 100]);
  await expect(page.getByTestId('synth-voice-count')).toHaveText('4 voices');
  await send([0x90, 61, 100]); // D after the fixed upward shift is muted.
  await expect(page.getByTestId('synth-voice-count')).toHaveText('4 voices');
  await send([0x80, 61, 0]);
  await send([0xb0, 64, 127]);
  await send([0x90, 60, 0]);
  await expect(page.getByTestId('synth-voice-count')).toHaveText('4 voices');
  await page.waitForTimeout(350);
  await send([0xb0, 64, 0]);
  await expect(page.getByTestId('synth-voice-count')).toHaveText('0 voices');
  const [take] = await Promise.all([page.waitForEvent('download'), button('Finish WAV').click()]);
  const pcm = await readFile((await take.path())!);
  expect(pcm.toString('ascii', 8, 12)).toBe('WAVE');
  let peak = 0;
  for (let i = 44; i + 1 < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
  expect(peak).toBeGreaterThan(200);
  await dismissWavReceipt(page, take.suggestedFilename());

  await button('Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  const [project] = await Promise.all([page.waitForEvent('download'), desk.getByRole('button', { name: 'Export JSON' }).click()]);
  const saved = JSON.parse(await readFile((await project.path())!, 'utf8'));
  expect(saved.liveMidiDevice).toBe(saved.midiDevices[0].id);
  expect(saved.midiDevices[0].nodes.map((n: { kind: string }) => n.kind)).toEqual(['random', 'scale', 'chord']);
  const notes = saved.phrase.layers[0].events.filter((x: { event: { type: string } }) => x.event.type === 'noteOn');
  expect(notes).toHaveLength(48);
  const firstChord = notes.slice(0, 4).map((x: { event: { note: number } }) => x.event.note);
  expect(firstChord).toEqual([52, 55, 59, 62]);
  await writeFile(info.outputPath('pitch-workshop.json'), JSON.stringify({
    savedActiveGraph: saved.midiDevices[0], printedNotes: notes.length, firstChord,
    pcmPeak: peak, bytes: pcm.length, bitsPerSample: pcm.readUInt16LE(34), sampleRate: pcm.readUInt32LE(24),
  }, null, 2));
});
