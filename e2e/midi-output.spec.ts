import { expect, test } from '@playwright/test';

declare global {
  interface Window {
    cfOutputProbe: {
      data: number[][];
      inbound(bytes: number[]): void;
      plug(connected: boolean): void;
      opens(): number;
    };
  }
}

test('an explicitly chosen system output receives local keys and pads, isolates incoming hardware, and disarms on unplug or reload', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let opens = 0;
    const data: number[][] = [];
    class Input extends EventTarget {
      id = 'input-1';
      type = 'input';
      name = 'Loopback input';
      state = 'connected';
      async open() {
        return this;
      }
      async close() {
        return this;
      }
    }
    class Output extends EventTarget {
      id = 'output-1';
      type = 'output';
      name = 'External test synth';
      state = 'connected';
      async open() {
        opens++;
        return this;
      }
      async close() {
        return this;
      }
      send(bytes: number[]) {
        if (this.state === 'disconnected') throw Error('port lost');
        data.push(Array.from(bytes));
      }
    }
    const input = new Input(),
      output = new Output();
    const access = Object.assign(new EventTarget(), {
      inputs: new Map([[input.id, input]]),
      outputs: new Map([[output.id, output]]),
    });
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: async () => access,
    });
    window.cfOutputProbe = {
      data,
      opens: () => opens,
      inbound(bytes) {
        input.dispatchEvent(
          Object.assign(new Event('midimessage'), { data: new Uint8Array(bytes) }),
        );
      },
      plug(connected) {
        output.state = connected ? 'connected' : 'disconnected';
        if (connected) access.outputs.set(output.id, output);
        else access.outputs.delete(output.id);
        access.dispatchEvent(Object.assign(new Event('statechange'), { port: output }));
      },
    };
  });
  await page.goto('/?workspace=legacy');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Start audio').click();
  await expect(button('Audio on')).toBeVisible();
  await button('Connect MIDI').click();
  const panel = page.getByRole('dialog', { name: 'MIDI connections', exact: true });
  await panel.getByText('External MIDI output', { exact: true }).click();
  await expect(panel.getByLabel('Send local keys to')).toHaveValue('');
  expect(await page.evaluate(() => window.cfOutputProbe.opens())).toBe(0);
  await panel.getByLabel('Output channel').selectOption('3');
  await panel.getByLabel('Send local keys to').selectOption({ label: 'External test synth' });
  await expect(
    panel.getByText('Sending local keys and pads to External test synth.'),
  ).toBeVisible();
  await panel.getByRole('button', { name: 'Close dialog' }).click();
  await page.evaluate(() => {
    window.cfOutputProbe.inbound([144, 64, 116]);
    window.cfOutputProbe.inbound([128, 64, 0]);
  });
  expect(await page.evaluate(() => window.cfOutputProbe.data)).toEqual([]);
  await page.keyboard.down('a');
  await page.keyboard.up('a');
  await page.keyboard.down('1');
  await page.keyboard.up('1');
  const bytes = await page.evaluate(() => window.cfOutputProbe.data);
  const ons = bytes.filter((m) => m[0] === 0x92),
    offs = bytes.filter((m) => m[0] === 0x82);
  expect(ons.length).toBeGreaterThanOrEqual(4);
  expect(ons.map((m) => m[1])).toEqual(offs.map((m) => m[1]));
  await button('Sustain latch').click();
  await page.keyboard.down('a');
  await button('Panic').click();
  await page.keyboard.up('a');
  const cleanup = await page.evaluate(() => window.cfOutputProbe.data);
  expect(cleanup).toContainEqual([0xb2, 64, 127]);
  expect(cleanup).toContainEqual([0xb2, 64, 0]);
  expect(cleanup).toContainEqual([0xb2, 120, 0]);
  await page.evaluate(() => window.cfOutputProbe.plug(false));
  await button('Loopback input').click();
  await panel.getByText('External MIDI output', { exact: true }).click();
  await expect(panel.getByLabel('Send local keys to')).toHaveValue('');
  await expect(panel.getByText(/Output disconnected/)).toBeVisible();
  await page.evaluate(() => window.cfOutputProbe.plug(true));
  await expect(panel.getByLabel('Send local keys to')).toBeEnabled();
  await expect(panel.getByLabel('Send local keys to')).toHaveValue('');
  await page.reload();
  await button('Connect MIDI').click();
  await panel.getByText('External MIDI output', { exact: true }).click();
  await expect(panel.getByLabel('Send local keys to')).toHaveValue('');
  expect(await page.evaluate(() => window.cfOutputProbe.opens())).toBe(0);
});
