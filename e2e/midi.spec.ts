import { test, expect, type Page } from '@playwright/test';

type Sim = { message(data: number[]): void; plugged(connected: boolean): void };
declare global {
  interface Window {
    chromaforgeTestMidi: Sim;
  }
}

async function installSimulatedInput(page: Page) {
  await page.addInitScript(() => {
    class Input extends EventTarget {
      readonly type = 'input';
      readonly id = 'test:keyboard';
      readonly name = 'Test USB keyboard';
      state = 'connected';
      async open() {
        return this;
      }
      async close() {
        return this;
      }
    }
    const input = new Input();
    const access = Object.assign(new EventTarget(), { inputs: new Map([[input.id, input]]) });
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: async () => access,
    });
    window.chromaforgeTestMidi = {
      message(data) {
        if (input.state === 'connected')
          input.dispatchEvent(
            Object.assign(new Event('midimessage'), { data: Uint8Array.from(data) }),
          );
      },
      plugged(connected) {
        input.state = connected ? 'connected' : 'disconnected';
        access.dispatchEvent(Object.assign(new Event('statechange'), { port: input }));
      },
    };
  });
}

test('simulated MIDI controller learns a real control, retains assignments, and reconnects', async ({
  page,
}) => {
  await installSimulatedInput(page);
  await page.goto('./');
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
  await page.goto('./');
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
  await page.goto('./');
  await page.getByRole('button', { name: 'Start audio' }).click();
  await expect(page.getByRole('button', { name: 'Audio on' })).toBeVisible();
  await page.getByRole('button', { name: 'Connect MIDI' }).click();
  await expect(page.getByLabel('Input device')).toHaveValue('test:keyboard');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  const count = page.locator('.statusbar').getByText(/^\d+ voices$/);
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
  await expect(count).not.toHaveText('0 voices');
  await page.getByRole('button', { name: 'Panic', exact: true }).click();
  await expect(count).toHaveText('0 voices');
});
