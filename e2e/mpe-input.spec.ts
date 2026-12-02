import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { installSimulatedInput } from './sim-midi-input';
import { parseProject } from '../src/model';

test('simulated lower-zone MPE records a chord, saves individual expression, reconnects and downloads sounding WAV', async ({
  page,
}, testInfo) => {
  await installSimulatedInput(page, 'Simulated expressive controller');
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await page.getByRole('button', { name: 'Connect MIDI' }).click();
  const panel = page.getByRole('dialog', { name: 'MIDI connections' });
  await panel.getByText('Per-note expression (MPE)', { exact: true }).click();
  await panel.getByLabel('Expression mode').selectOption('lower');
  await panel.getByLabel('Finger bend range').selectOption('12');
  await page.evaluate(() => {
    const { message } = window.chromaforgeTestMidi;
    message([0x91, 60, 105]);
    message([0x92, 69, 95]);
  });
  const voices = page.getByTestId('synth-voice-count');
  await expect(voices).toHaveText('2 voices');
  await page.evaluate(() => {
    const { message } = window.chromaforgeTestMidi;
    message([0xe1, 127, 127]);
    message([0xb1, 74, 110]);
    message([0xd2, 84]);
    message([0xb0, 64, 127]);
    message([0x81, 60, 0]);
    message([0x92, 69, 0]);
  });
  await page.waitForTimeout(1300);
  await expect(voices).toHaveText('2 voices');
  await page.evaluate(() => window.chromaforgeTestMidi.message([0xb0, 64, 0]));
  await expect(voices).toHaveText('0 voices', { timeout: 7000 });
  await page.evaluate(() => window.chromaforgeTestMidi.plugged(false));
  await expect(panel.getByText('Device disconnected', { exact: true })).toBeVisible();
  await page.evaluate(() => window.chromaforgeTestMidi.plugged(true));
  await expect(panel.getByText('WAITING FOR INPUT')).toBeVisible();
  await expect(panel.getByLabel('Finger bend range')).toHaveValue('12');
  await panel.getByRole('button', { name: 'Close dialog' }).click();
  const [wav] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Finish WAV', exact: true }).click(),
  ]);
  const bytes = await readFile((await wav.path())!);
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
  let peak = 0;
  for (let i = 44; i + 1 < bytes.length; i += 2)
    peak = Math.max(peak, Math.abs(bytes.readInt16LE(i)));
  expect(peak).toBeGreaterThan(200);
  const wavPath = testInfo.outputPath('simulated-mpe-chord.wav');
  await writeFile(wavPath, bytes);
  await testInfo.attach('simulated-mpe-chord.wav', { path: wavPath, contentType: 'audio/wav' });
  await page
    .getByRole('dialog', { name: 'Your WAV recording' })
    .getByRole('button', { name: 'Close dialog' })
    .click();
  await page.getByRole('button', { name: 'Capture last take', exact: true }).click();
  const capture = page.getByRole('dialog', { name: 'Capture last take' });
  await capture.getByRole('button', { name: 'Open captured take', exact: true }).click();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export JSON', exact: true }).click(),
  ]);
  const json = await readFile((await download.path())!, 'utf8');
  const project = parseProject(json);
  const on = project.phrase.layers
    .flatMap((l) => l.events.map((t) => t.event))
    .filter((e) => e.type === 'noteOn');
  const points = project.phrase.layers
    .flatMap((l) => l.events.map((t) => t.event))
    .filter((e) => e.type === 'noteExpression');
  const pitch = points.find((e) => e.dimension === 'pitch' && e.value === 12);
  expect(pitch?.id).toBe(on.find((e) => e.note === 60)?.id);
  expect(pitch).toBeDefined();
  const pressure = points.find((e) => e.dimension === 'pressure' && e.value > 0.65);
  expect(pressure?.id).toBe(on.find((e) => e.note === 69)?.id);
  expect(pressure).toBeDefined();
  expect(project.midi.profiles.find((p) => p.id === 'test:keyboard')?.mpe?.memberRange).toBe(12);
  const projectPath = testInfo.outputPath('mpe-performance.json');
  await writeFile(projectPath, json);
  await testInfo.attach('mpe-performance.json', {
    path: projectPath,
    contentType: 'application/json',
  });
});

test('play and shape a virtual MPE pad using only a keyboard, even after hardware access is denied', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: async () => {
        throw new DOMException('Denied', 'NotAllowedError');
      },
    }),
  );
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Connect MIDI' }).click();
  const panel = page.getByRole('dialog', { name: 'MIDI connections' });
  await expect(panel.getByText('Permission denied', { exact: true })).toBeVisible();
  await panel.getByText('Per-note expression (MPE)', { exact: true }).click();
  const pad = panel.getByRole('button', { name: 'MPE pad E4' });
  await pad.focus();
  await page.keyboard.down('Space');
  await expect(pad).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('synth-voice-count')).toHaveText('1 voice');
  await page.keyboard.press('ArrowRight');
  await expect(panel.getByText('Pitch 1 semitones')).toBeVisible();
  await page.keyboard.press('Shift+ArrowUp');
  await expect(panel.getByText('Pressure 10%')).toBeVisible();
  await page.keyboard.up('Space');
  await expect(pad).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('synth-voice-count')).toHaveText('0 voices');
});
