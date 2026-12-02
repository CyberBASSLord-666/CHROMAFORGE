import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { dismissWavReceipt } from './wav-receipt';

test('assigning a chord key to a single note releases held voices, records the mapped pitch, and persists the new layout', async ({
  page,
}) => {
  const patch = {
    ...FACTORY_PRESETS[0],
    osc1: 'sine' as const,
    osc2: 'sine' as const,
    tune1: 0,
    tune2: 0,
    detune: 0,
    mix: 0,
    sub: 0,
    noise: 0,
    attack: 0.002,
    sustain: 1,
    release: 0.014,
    cutoff: 10000,
    resonance: 0.71,
    lfoDepth: 0,
    filterAmount: 0,
    drive: 0,
    chorus: 0,
    reverb: 0,
    delay: 0,
  };
  const session = makeProject('Computer key probe', patch, emptyPhrase(), defaultMidiSettings());
  await page.addInitScript((s) => {
    if (localStorage.getItem('chromaforge.last-session')) return;
    localStorage.setItem('chromaforge.last-session', 'keymap');
    localStorage.setItem(
      'chromaforge.session.v1.keymap',
      JSON.stringify({ time: Date.now(), project: s }),
    );
  }, session);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  const keyboard = page.getByRole('region', { name: 'Performance keyboard' }),
    voice = page.getByTestId('synth-voice-count');
  const toggle = keyboard.getByRole('button', { name: 'Key assignments', exact: true }),
    edit = keyboard.getByRole('group', { name: 'Computer key assignments' });
  await page.keyboard.down('a');
  await expect(voice).toHaveText('1 voice');
  await toggle.click();
  await expect(voice).toHaveText('0 voices');
  await page.keyboard.up('a');
  async function learn(target: string, code: string) {
    await edit.getByLabel('Target').selectOption(target);
    await edit.getByRole('button', { name: 'Learn key' }).click();
    await page.keyboard.press(code);
  }
  await learn('notes/0', '1');
  await expect(edit.getByRole('status')).toContainText('moved from Pad 1');
  await learn('pads/0', 'z');
  await learn('sustain', 'x');
  await toggle.click();
  await expect(
    keyboard.getByRole('button', { name: 'Play C3', exact: true }).locator('small'),
  ).toHaveText('1');
  await expect(keyboard.getByText('X', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await page.keyboard.down('1');
  await expect(voice).toHaveText('1 voice');
  await page.waitForTimeout(230);
  await page.keyboard.up('1');
  const [wave] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Finish WAV', exact: true }).click(),
  ]);
  await dismissWavReceipt(page, wave.suggestedFilename());
  const bytes = await readFile((await wave.path())!),
    rate = bytes.readUInt32LE(24);
  const samples = Array.from(
    { length: (bytes.length - 44) / 4 },
    (_, i) => bytes.readInt16LE(44 + i * 4) / 32768,
  );
  const significant = samples.flatMap((v, i) => (Math.abs(v) > 0.004 ? [i] : []));
  const first = significant[0] + Math.round(rate * 0.02),
    last = significant.at(-1)! - Math.round(rate * 0.02),
    cross: number[] = [];
  for (let i = first + 1; i <= last; i++)
    if (samples[i - 1] <= 0 && samples[i] > 0)
      cross.push(i - 1 - samples[i - 1] / (samples[i] - samples[i - 1]));
  expect(cross.length).toBeGreaterThan(8);
  expect(
    Math.abs((rate * (cross.length - 1)) / (cross.at(-1)! - cross[0]) - 130.8128),
  ).toBeLessThan(0.7);
  await keyboard.getByRole('button', { name: 'Pads', exact: true }).click();
  await expect(keyboard.locator('[data-pad="0"] .cf-pad-index')).toHaveText('Z');
  await page.keyboard.down('x');
  await page.keyboard.down('z');
  await expect(voice).toHaveText('4 voices');
  await page.keyboard.up('z');
  await expect(keyboard.getByLabel('Sustain pedal state')).toHaveText('Held');
  await page.keyboard.up('x');
  await expect(voice).toHaveText('0 voices');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('My physical keys');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  const [json] = await Promise.all([
    page.waitForEvent('download'),
    desk.getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  const saved = JSON.parse(await readFile((await json.path())!, 'utf8'));
  expect(saved.version).toBe(7);
  expect(saved.controller.keymap.notes[0]).toBe('Digit1');
  expect(saved.controller.keymap.pads[0]).toBe('KeyZ');
  await page.reload();
  await expect(keyboard.locator('[data-pad="0"] .cf-pad-index')).toHaveText('Z');
  await toggle.click();
  await edit.getByRole('button', { name: 'Reset key assignments' }).click();
  await toggle.click();
  await expect(keyboard.locator('[data-pad="0"] .cf-pad-index')).toHaveText('1');
});
