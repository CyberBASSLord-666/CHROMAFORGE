import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('musician measures a named simulated echo path while the performing MIDI port stays active', async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    class Input extends EventTarget {
      readonly type = 'input';
      state = 'connected';
      connection = 'closed';
      constructor(
        public id: string,
        public name: string,
      ) {
        super();
      }
      async open() {
        this.connection = 'open';
        return this;
      }
      async close() {
        this.connection = 'closed';
        return this;
      }
      send(data: number[]) {
        this.dispatchEvent(
          Object.assign(new Event('midimessage'), { data: Uint8Array.from(data) }),
        );
      }
    }
    const keys = new Input('keys', 'Stage keyboard'),
      ret = new Input('return', 'Loop return');
    const out = {
      type: 'output',
      id: 'send',
      name: 'Loop send',
      state: 'connected',
      open: async () => out,
      close: async () => out,
      send(data: number[]) {
        if (data[0] === 0xaf) setTimeout(() => ret.send(data), 4);
      },
    };
    const access = Object.assign(new EventTarget(), {
      inputs: new Map([
        [keys.id, keys],
        [ret.id, ret],
      ]),
      outputs: new Map([[out.id, out]]),
    });
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: async () => access,
    });
  });
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Connect MIDI' }).click();
  const panel = page.getByRole('dialog', { name: 'MIDI connections' });
  await panel.getByText('MIDI return-path test', { exact: true }).click();
  await panel.getByLabel('Test output', { exact: true }).selectOption('send');
  await panel.getByLabel('Return input', { exact: true }).selectOption('return');
  await panel.getByRole('button', { name: 'Measure MIDI round trip' }).click();
  await expect(panel.getByText('All 16 probes returned.')).toBeVisible();
  const report = panel.locator('.midi-probe-results');
  await expect(report).toContainText('16 of 16 sent (16 planned)');
  const median = await report.locator('dd').nth(1).innerText();
  expect(parseFloat(median)).toBeGreaterThan(0);
  expect(await panel.getByLabel('Input device').inputValue()).toBe('keys');
  const evidencePath = testInfo.outputPath('simulated-midi-round-trip.json');
  await writeFile(
    evidencePath,
    JSON.stringify({ simulated: true, report: await report.innerText() }),
  );
  await testInfo.attach('simulated-midi-round-trip.json', {
    path: evidencePath,
    contentType: 'application/json',
  });
  await panel.getByRole('button', { name: 'Measure MIDI round trip' }).click();
  await panel.getByRole('button', { name: 'Cancel measurement' }).click();
  await expect(panel.getByText('Measurement cancelled.')).toBeVisible();
});
