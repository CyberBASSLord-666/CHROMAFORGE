import { expect, test } from '@playwright/test';
declare global {
  interface Window {
    cfClockProbe: {
      data: { bytes: number[]; at: number }[];
      clears: () => number;
      inbound(bytes: number[]): void;
      plug(connected: boolean): void;
    };
  }
}
test('Studio arrangement synchronizes simulated hardware and accepts isolated incoming remote transport', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let clears = 0;
    const data: { bytes: number[]; at: number }[] = [];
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
        return this;
      }
      async close() {
        return this;
      }
      clear() {
        clears++;
      }
      send(bytes: number[], at = performance.now()) {
        if (this.state === 'disconnected') throw Error('port lost');
        data.push({ bytes: Array.from(bytes), at });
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
    window.cfClockProbe = {
      data,
      clears: () => clears,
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
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await b('Start audio').click();
  await b('Studio').click();
  await b('Load demo').click();
  await b('Arrange').click();
  await b('Connect MIDI').click();
  const dialog = page.getByRole('dialog', { name: 'MIDI connections' }),
    summary = (text: string) => dialog.getByText(text, { exact: true });
  await summary('External MIDI output').click();
  await dialog.getByLabel('Send local keys to').selectOption('output-1');
  const clock = dialog.getByLabel('Send Studio arrangement clock');
  await expect(clock).not.toBeChecked();
  await clock.check();
  await b('Close dialog').click();
  await b('Play arrangement').click();
  const read = () => page.evaluate(() => window.cfClockProbe.data);
  await expect
    .poll(async () => (await read()).filter((e) => e.bytes[0] === 248).length)
    .toBeGreaterThanOrEqual(28);
  const sent = await read(),
    ticks = sent.filter((e) => e.bytes[0] === 248);
  expect(sent[0].bytes).toEqual([250]);
  expect(ticks[0].at).toBeGreaterThan(0);
  const beatMs = ticks[24].at - ticks[0].at;
  expect(beatMs).toBeGreaterThan(200);
  expect(beatMs).toBeLessThan(1500);
  for (let i = 1; i < 24; i++)
    expect(Math.abs(ticks[i].at - ticks[i - 1].at - beatMs / 24)).toBeLessThan(12);
  await b('Stop studio').click();
  expect((await read()).at(-1)?.bytes).toEqual([252]);
  await b('Play from section 2').click();
  await expect.poll(async () => (await read()).some((e) => e.bytes[0] === 251)).toBe(true);
  const positioned = (await read()).find((e) => e.bytes[0] === 242)!.bytes;
  expect(positioned[1] + 128 * positioned[2]).toBeGreaterThan(0);
  await b('Panic').click();
  await expect
    .poll(async () => (await read()).filter((e) => e.bytes[0] === 252).length)
    .toBeGreaterThanOrEqual(2);
  await b('Loopback input').click();
  await summary('Incoming clock and remote transport').click();
  await dialog.getByLabel('Remote-control Studio transport').check();
  const receive = (...messages: number[][]) =>
    page.evaluate((ms) => ms.forEach((m) => window.cfClockProbe.inbound(m)), messages);
  const previous = (await read()).filter((e) => e.bytes[0] === 248).length;
  await receive([248], [250]);
  await expect(b('Stop studio')).toBeEnabled();
  await receive([252], [242, 1, 0], [251]);
  await expect(
    dialog.getByText(/Set Song Position to a Studio arrangement section start/i),
  ).toBeVisible();
  await receive([252], [242, positioned[1], positioned[2]], [251]);
  await expect(b('Stop studio')).toBeEnabled();
  await receive([252]);
  await expect(b('Stop studio')).toBeDisabled();
  expect((await read()).filter((e) => e.bytes[0] === 248)).toHaveLength(previous);
  expect(await page.evaluate(() => window.cfClockProbe.clears())).toBeGreaterThan(0);
  await b('Close dialog').click();
  await b('Project').click();
  await receive([250]);
  await b('Close dialog').click();
  await b('Loopback input').click();
  await summary('Incoming clock and remote transport').click();
  await expect(dialog.getByText(/close the project desk/i)).toBeVisible();
  await expect(b('Stop studio')).toBeDisabled();
});
