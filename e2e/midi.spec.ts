import { test, expect } from '@playwright/test';

import {installSimulatedInput} from './sim-midi-input';

test('simulated MIDI controller learns a real control, retains assignments, and reconnects', async ({
  page,
}) => {
  await installSimulatedInput(page);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Connect MIDI' }).click();
  const panel = page.getByRole('dialog', { name: 'MIDI connections' });
  await expect(panel.getByText('WAITING FOR INPUT')).toBeVisible();
  await expect(panel.getByLabel('Input device')).toHaveValue('test:keyboard');
  await panel.getByLabel('Sound control').selectOption('heat');
  await panel.getByRole('button', { name: 'Learn', exact: true }).click();
  await page.evaluate(() => window.chromaforgeTestMidi.message([0xb0, 74, 0]));
  await expect(panel.getByText('CC 74 · Ch 1')).toBeVisible();
  const heat = page.locator('[role=slider][aria-label=Heat]');
  const initial = await heat.getAttribute('aria-valuenow');
  // Learning a control is silent. Crossing the patch's current value picks up the parameter.
  await expect(heat).toHaveAttribute('aria-valuenow', initial!);
  await page.evaluate(() => window.chromaforgeTestMidi.message([0xb0, 74, 127]));
  await expect(heat).toHaveAttribute('aria-valuenow', '100');
  await panel.getByLabel('Heat maximum percent').fill('75');
  await panel.getByRole('checkbox', { name: 'Invert' }).check();
  await panel.getByRole('checkbox', { name: 'Pickup' }).uncheck();
  await page.evaluate(() => window.chromaforgeTestMidi.message([0xb0, 74, 0]));
  await expect(heat).toHaveAttribute('aria-valuenow', '75');
  await page.reload();
  await page.getByRole('button', { name: 'Connect MIDI' }).click();
  await expect(panel.getByText('CC 74 · Ch 1')).toBeVisible();
  await expect(panel.getByRole('checkbox', { name: 'Invert' })).toBeChecked();
  await expect(panel.getByLabel('Heat maximum percent')).toHaveValue('75');
  await page.evaluate(() => window.chromaforgeTestMidi.plugged(false));
  await expect(panel.getByText('Device disconnected', { exact: true })).toBeVisible();
  await page.evaluate(() => window.chromaforgeTestMidi.plugged(true));
  await expect(panel.getByText('WAITING FOR INPUT')).toBeVisible();
  await page.evaluate(() => window.chromaforgeTestMidi.message([0xb0, 74, 127]));
  await expect(heat).toHaveAttribute('aria-valuenow', '0');
  await panel.getByRole('button', { name: 'Clear Heat assignment' }).click();
  await expect(panel.getByText('CC 74 · Ch 1')).toHaveCount(0);
});

test('recovers from an initially denied MIDI request and reports an empty device list', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let tries = 0;
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: async () => {
        if (!tries++) throw new DOMException('User denied access', 'NotAllowedError');
        return Object.assign(new EventTarget(), { inputs: new Map() });
      },
    });
  });
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Connect MIDI' }).click();
  const panel = page.getByRole('dialog', { name: 'MIDI connections' });
  await expect(panel.getByText('Permission denied', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Retry connection' }).click();
  await expect(panel.getByText('No devices detected', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Learn', exact: true })).toBeDisabled();
});

test('a simulated 16-note MIDI chord sustains, releases, and survives rapid repeats and Panic', async ({
  page,
}) => {
  await installSimulatedInput(page);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio' }).click();
  await expect(page.getByRole('button', { name: 'Audio on' })).toBeVisible();
  await page.getByRole('button', { name: 'Connect MIDI' }).click();
  await expect(page.getByLabel('Input device')).toHaveValue('test:keyboard');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  const count = page.getByTestId('synth-voice-count');
  await page.evaluate(() => {
    const { message } = window.chromaforgeTestMidi;
    for (let n = 48; n < 64; n++) message([0x90, n, 56 + (n - 48) * 4]);
    message([0xe0, 40, 65]);
    message([0xd0, 60]);
    message([0xb0, 64, 127]);
    for (let n = 48; n < 64; n++) message([0x90, n, 0]);
  });
  await expect(count).toHaveText('16 voices');
  // Hold longer than this patch's 1.1 s amp release so a dropped sustain is observable.
  await page.waitForTimeout(1400);
  await expect(count).toHaveText('16 voices');
  await page.evaluate(() => window.chromaforgeTestMidi.message([0xb0, 64, 0]));
  await expect(count).toHaveText('0 voices', { timeout: 7000 });
  await page.evaluate(() => {
    const { message } = window.chromaforgeTestMidi;
    for (let i = 0; i < 30; i++) {
      message([0x90, 63, 72]);
      message([0x90, 63, 96]);
      message([0x80, 63, 0]);
      message([0x90, 63, 0]);
    }
    message([0x90, 67, 112]);
    message([0xb0, 64, 127]);
    message([0x80, 67, 0]);
  });
  await expect(count).toHaveText(/^[1-9]\d* voices?$/);
  await page.getByRole('button', { name: 'Panic', exact: true }).click();
  await expect(count).toHaveText('0 voices');
});

test('automatic project resume preserves newer controller settings and explicit open restores saved assignments', async ({ page }) => {
  await installSimulatedInput(page);
  const button = (name: string) => page.getByRole('button', {name, exact:true});
  const panel = page.getByRole('dialog', {name:'MIDI connections'});
  const desk = page.getByRole('dialog', {name:'Project desk'});
  const learn = async (cc: number) => {
    await panel.getByLabel('Sound control').selectOption('heat');
    await panel.getByRole('button', {name:'Learn', exact:true}).click();
    await page.evaluate(cc => window.chromaforgeTestMidi.message([0xb0, cc, 0]), cc);
    await expect(panel.getByText('CC ' + cc + ' · Ch 1', {exact:true})).toBeVisible();
  };
  await page.goto('./?workspace=legacy');
  await button('Connect MIDI').click();
  await learn(71);
  await panel.getByRole('button', {name:'Close dialog',exact:true}).click();
  await button('Project').click();
  await desk.getByLabel('Session name').fill('Controller rehearsal');
  await desk.getByRole('button', {name:'Save project',exact:true}).click();
  await expect(desk.getByRole('button', {name:/Controller rehearsal/})).toBeVisible();
  await desk.getByRole('button', {name:'Close dialog',exact:true}).click();

  await button('Test USB keyboard').or(button('Connect MIDI')).click();
  await learn(74);
  await panel.getByLabel('Heat maximum percent').fill('73');
  await panel.getByRole('checkbox', {name:'Invert'}).check();
  await panel.getByRole('checkbox', {name:'Pickup'}).uncheck();
  await page.reload();
  await button('Connect MIDI').click();
  await expect(panel.getByText('CC 74 · Ch 1', {exact:true})).toBeVisible();
  await expect(panel.getByLabel('Heat maximum percent')).toHaveValue('73');
  await expect(panel.getByRole('checkbox', {name:'Invert'})).toBeChecked();
  await page.evaluate(() => window.chromaforgeTestMidi.message([0xb0, 74, 0]));
  await expect(page.locator('[role=slider][aria-label=Heat]')).toHaveAttribute('aria-valuenow', '73');
  await panel.getByRole('button', {name:'Close dialog',exact:true}).click();

  await button('Project').click();
  await desk.getByRole('button', {name:/Controller rehearsal/}).click();
  await desk.getByRole('button', {name:'Discard changes', exact:true}).click();
  await expect(desk).toBeHidden();
  await button('Test USB keyboard').or(button('Connect MIDI')).click();
  await expect(panel.getByText('CC 71 · Ch 1', {exact:true})).toBeVisible();
  await expect(panel.getByText('CC 74 · Ch 1', {exact:true})).toHaveCount(0);
  // A missing or unreadable local preference falls back to the named project's valid snapshot.
  for (const value of [null, '{unreadable']) {
    await page.evaluate(value => {
      if (value === null) localStorage.removeItem('chromaforge.midi.v1');
      else localStorage.setItem('chromaforge.midi.v1', value);
    }, value);
    await page.reload();
    await button('Connect MIDI').click();
    await expect(panel.getByText('CC 71 · Ch 1', {exact:true})).toBeVisible();
  }
});
