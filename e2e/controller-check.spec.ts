import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { installSimulatedInput } from './sim-midi-input';

test('a simulated selected port creates a controller report that survives closing the panel and reconnecting', async ({
  page,
}, testInfo) => {
  await installSimulatedInput(page, 'Simulated controller check');
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Connect MIDI', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'MIDI connections' });
  await expect(panel.getByLabel('Input device')).toHaveValue('test:keyboard');
  const details = panel
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: 'Controller check' }) });
  await details.locator('summary').click();
  await details.getByLabel('Input source for this check').selectOption('virtual-or-simulated');
  await details.getByRole('button', { name: 'Start controller check' }).click();
  await panel.getByLabel('Sound control').selectOption('heat');
  await panel.getByRole('button', { name: 'Learn', exact: true }).click();
  await page.evaluate(() => {
    const m = window.chromaforgeTestMidi.message;
    m([0xb1, 74, 0]);
    m([0xb1, 74, 127]);
    m([0xb1, 74, 0]);
  });
  await panel.getByRole('button', { name: 'Close dialog' }).click();
  await page.evaluate(() => {
    const c = window.chromaforgeTestMidi;
    for (const bytes of [
      [0x91, 61, 32],
      [0x91, 61, 96],
      [0x91, 61, 0],
      [0x81, 61, 0],
      [0xb1, 64, 127],
      [0xb1, 64, 0],
      [0xb1, 74, 96],
      [0xe1, 0, 69],
      [0xd1, 95],
      [0xa1, 61, 70],
    ])
      c.message(bytes);
    c.plugged(false);
  });
  await page.getByRole('button', { name: 'Connect MIDI', exact: true }).click();
  await expect(panel.getByText('Device disconnected', { exact: true })).toBeVisible();
  await page.evaluate(() => window.chromaforgeTestMidi.plugged(true));
  await expect(panel.getByText('WAITING FOR INPUT')).toBeVisible();
  await page.evaluate(() => {
    window.chromaforgeTestMidi.message([0x92, 64, 65]);
    window.chromaforgeTestMidi.message([0x82, 64, 0]);
  });
  await details.locator('summary').click();
  await expect(details.getByLabel('Input source for this check')).toHaveValue(
    'virtual-or-simulated',
  );
  await expect(details.getByText(/3 note attacks · 3 paired releases/)).toBeVisible();
  await details.getByRole('button', { name: 'Finish controller check' }).click();
  const pending = page.waitForEvent('download');
  await details.getByRole('button', { name: 'Download controller report' }).click();
  const file = testInfo.outputPath('simulated-controller-check.json');
  await (await pending).saveAs(file);
  const report = JSON.parse(await readFile(file, 'utf8'));
  expect(report).toMatchObject({
    format: 'chromaforge-controller-check',
    status: 'finished',
    inputName: 'Simulated controller check',
    sourceReportedByMusician: 'virtual-or-simulated',
    physicalTransportIndependentlyVerified: false,
    messages: 15,
    channels: [2, 3],
    notes: {
      on: 3,
      off: 3,
      paired: 3,
      stillHeld: 0,
      interruptedByDisconnect: 0,
      unmatchedOff: 0,
      velocityRange: [32, 96],
    },
    controls: {
      numbers: [64, 74],
      sustainDown: true,
      sustainUp: true,
      pitchBendMessages: 1,
      channelPressureMessages: 1,
      polyPressureMessages: 1,
    },
    midiLearn: { learned: [{ target: 'heat', channel: 2, cc: 74 }], moved: ['heat'] },
    connection: { disconnects: 1, reconnects: 1, messagesAfterReconnect: 2 },
  });
  expect(JSON.stringify(report)).not.toContain('test:keyboard');
});
