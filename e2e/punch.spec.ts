import { test, expect } from '@playwright/test';
import { dismissWavReceipt } from './wav-receipt';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { defaultControllerSettings } from '../src/model/controller';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';

function tone(hz: number, seconds: number) {
  const rate = 16000,
    frames = rate * seconds;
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
    wave.writeInt16LE(Math.round(10000 * Math.sin((2 * Math.PI * hz * i) / rate)), 44 + 2 * i);
  return wave;
}

function crossings(wave: Buffer, from: number, seconds: number) {
  expect(wave.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wave.readUInt16LE(34)).toBe(16);
  const rate = wave.readUInt32LE(24),
    step = 2 * wave.readUInt16LE(22);
  let count = 0,
    prev = 0;
  for (let i = Math.round(rate * from); i < Math.round(rate * (from + seconds)); ++i) {
    const value = wave.readInt16LE(44 + i * step);
    if (value > 0 && prev <= 0) count++;
    prev = value;
  }
  return count / seconds;
}

test('punch-out closes the actual recorder and changes only the selected part of an exported take', async ({
  page,
  browserName,
}, info) => {
  // WebKit on hosted macOS has no approved physical input. Print the real synth
  // there, while Chromium exercises a generated MediaStream through the mic route.
  const print = browserName === 'webkit';
  if (print) {
    const patch = {
      ...FACTORY_PRESETS[0],
      osc1: 'sine' as const,
      osc2: 'sine' as const,
      tune1: 0,
      tune2: 0,
      mix: 0,
      detune: 0,
      sub: 0,
      noise: 0,
      drive: 0,
      delay: 0,
      reverb: 0,
      chorus: 0,
      filterAmount: 0,
      lfoDepth: 0,
      cutoff: 16000,
      attack: 0.002,
      sustain: 1,
      volume: 0.8,
    };
    const project = makeProject(
      'Calibrated punch input',
      patch,
      emptyPhrase(),
      defaultMidiSettings(),
      { ...defaultControllerSettings(), octave: 1 },
    );
    await page.addInitScript((p) => {
      localStorage.setItem('chromaforge.last-session', 'punch-print');
      localStorage.setItem(
        'chromaforge.session.v1.punch-print',
        JSON.stringify({ time: Date.now(), project: p }),
      );
    }, project);
  } else {
    await page.addInitScript(() => {
      const devices = new EventTarget();
      Object.defineProperties(devices, {
        enumerateDevices: { value: async () => [] },
        getUserMedia: {
          value: async () => {
            const ctx = new AudioContext();
            const dst = ctx.createMediaStreamDestination(),
              oscillator = ctx.createOscillator(),
              gain = ctx.createGain();
            oscillator.frequency.value = 440;
            gain.gain.value = 0.25;
            oscillator.connect(gain).connect(dst);
            oscillator.start();
            await ctx.resume();
            return dst.stream;
          },
        },
      });
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, get: () => devices });
    });
  }
  await page.goto('./?workspace=legacy');
  if (print) await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  const recorder = page.getByRole('region', { name: 'Timeline take recorder' });
  await recorder
    .getByLabel('Import timeline audio file')
    .setInputFiles({ name: 'Original 220 Hz.wav', mimeType: 'audio/wav', buffer: tone(220, 2) });
  await expect(recorder.getByRole('status')).toContainText('added at beat');
  await recorder.getByText('Punch recording', { exact: true }).click();
  await recorder.getByLabel('Punch-in beat').fill('1');
  await recorder.getByLabel('Punch-out beat').fill('3');
  await recorder.getByRole('button', { name: 'Enable punch range' }).click();
  if (print) await recorder.getByLabel('Recording source').selectOption('print');
  await recorder.getByRole('button', { name: 'Enable input' }).click();
  await expect(recorder.getByRole('status')).toContainText('Input ready.', { timeout: 12000 });
  if (print) {
    // Default H is the ninth semitone above C4 in this fixture (A4, 440 Hz).
    await page.keyboard.down('h');
    await expect
      .poll(() =>
        recorder
          .getByLabel('Input level', { exact: true })
          .evaluate((el) => Number(el.getAttribute('value'))),
      )
      .toBeGreaterThan(-45);
  }
  await recorder.getByRole('button', { name: 'Record take' }).click();
  await expect(recorder.getByRole('status')).toContainText('Punch-out reached.', {
    timeout: 15000,
  });
  if (print) await page.keyboard.up('h');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export timeline WAV', exact: true }).click(),
  ]);
  const filename = info.outputPath('punched-stereo.wav');
  await download.saveAs(filename);
  const mixed = await readFile(filename);
  for (const [from, frequency] of [
    [0.1, 220],
    [0.7, 440],
    [1.65, 220],
  ]) {
    expect(Math.abs(crossings(mixed, from, 0.2) - frequency)).toBeLessThan(12);
  }
  await dismissWavReceipt(page, download.suggestedFilename());
  const sources = page.getByRole('combobox', { name: 'Original recording', exact: true });
  if (!(await sources.isVisible()))
    await page.getByText('Project audio & storage', { exact: true }).click();
  await sources.selectOption({
    label: await sources
      .locator('option')
      .filter({ hasText: print ? 'Instrument take' : 'Mic take' })
      .innerText(),
  });
  const [original] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download original WAV' }).click(),
  ]);
  const take = await readFile((await original.path())!);
  expect(take.readUInt32LE(40) / take.readUInt16LE(32)).toBe(take.readUInt32LE(24));
});
