import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { makeProject, FACTORY_PRESETS } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { demoStudio } from '../src/studio/model';
import { dismissWavReceipt } from './wav-receipt';

type Probe = { meters: AnalyserNode[]; ports: Set<MessagePort>; hits: number };
async function monitor(page: Page) {
  return page.evaluate(() => {
    const probe = (window as unknown as { demoMeter: Probe }).demoMeter;
    return {
      levels: probe.meters.map((m) => {
        const data = new Float32Array(m.fftSize);
        m.getFloatTimeDomainData(data);
        return data.reduce((n, v) => Math.max(n, Math.abs(v)), 0);
      }),
      synths: probe.ports.size,
      drums: probe.hits,
    };
  });
}
test('listen to two real multitrack demos from Demos, with monitor signal and a dry live recording, while preserving an existing populated arrangement', async ({
  page,
}) => {
  const project = makeProject(
    'Keep my studio',
    FACTORY_PRESETS[6],
    { ...emptyPhrase(), bpm: 103 },
    defaultMidiSettings(),
    undefined,
    demoStudio(),
  );
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'demo-probe');
    localStorage.setItem(
      'chromaforge.session.v1.demo-probe',
      JSON.stringify({ time: Date.now(), project: p }),
    );
    const probe: Probe = { meters: [], ports: new Set(), hits: 0 };
    Object.assign(window, { demoMeter: probe });
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (...args: Parameters<AudioNode['connect']>) {
      if (
        args[0] instanceof AudioDestinationNode &&
        this instanceof GainNode &&
        this.context instanceof AudioContext
      ) {
        const m = this.context.createAnalyser();
        m.fftSize = 2048;
        probe.meters.push(m);
        Reflect.apply(connect, this, [m]);
      }
      return Reflect.apply(connect, this, args);
    } as AudioNode['connect'];
    const send = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (...args: Parameters<MessagePort['postMessage']>) {
      if (args[0]?.event?.type === 'noteOn') probe.ports.add(this);
      return Reflect.apply(send, this, args);
    };
    const strike = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (
      ...args: Parameters<AudioBufferSourceNode['start']>
    ) {
      if (this.context instanceof AudioContext) probe.hits++;
      return Reflect.apply(strike, this, args);
    };
  }, project);
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await page.getByRole('button', { name: 'Browse demo songs', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Demo songs', exact: true });
  const play = (title: string) =>
    modal.getByRole('button', { name: 'Listen to ' + title, exact: true });
  await play('Midnight Switchboard').click();
  await expect(modal.getByText('Playing preview · Midnight Switchboard · 0:20')).toBeVisible();
  await expect.poll(async () => Math.max(...(await monitor(page)).levels)).toBeGreaterThan(0.015);
  await expect.poll(async () => (await monitor(page)).synths).toBeGreaterThanOrEqual(2);
  await expect.poll(async () => (await monitor(page)).drums).toBeGreaterThanOrEqual(2);
  await play('Glass Voltage').click();
  await expect(modal.getByText('Playing preview · Glass Voltage · 0:20')).toBeVisible();
  const levels = async () => (await monitor(page)).levels;
  await expect.poll(async () => (await levels()).at(-1) ?? 0).toBeGreaterThan(0.015);
  await expect.poll(async () => Math.max(0, ...(await levels()).slice(0, -1))).toBeLessThan(0.0001);
  // Filtering away the playing row still exposes the stop control.
  await modal.getByRole('searchbox').fill('Cathedral');
  await modal.getByRole('button', { name: 'Stop current demo preview' }).click();
  await expect.poll(async () => Math.max(0, ...(await levels()))).toBeLessThan(0.0001);
  await play('Cathedral Relay').click();
  await expect(modal.getByText('Playing preview · Cathedral Relay · 0:20')).toBeVisible();
  await modal.getByRole('button', { name: 'Open tracks for Cathedral Relay' }).click();
  await expect(
    page.getByRole('heading', { name: 'Cathedral Relay.mid', exact: true }),
  ).toBeVisible();
  await expect.poll(async () => Math.max(0, ...(await levels()))).toBeLessThan(0.0001);
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Performance', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Browse demo songs', exact: true })).toBeFocused();
  const [rec] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Finish WAV', exact: true }).click(),
  ]);
  const wav = await readFile((await rec.path())!);
  await dismissWavReceipt(page, rec.suggestedFilename());
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.length).toBeGreaterThan(5000);
  expect(wav.subarray(44).every((v) => v === 0)).toBe(true);
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [exported] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export JSON', exact: true }).click(),
  ]);
  const actual = JSON.parse((await readFile((await exported.path())!)).toString());
  expect(actual.name).toBe(project.name);
  expect(actual.studio).toEqual(project.studio);
  expect(actual.phrase).toEqual(project.phrase);
  expect(actual.patch).toEqual(project.patch);
});
test('direct mobile demo listening reports a missing score, cancels a pending fetch and starts audio from the Listen gesture', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await page.getByRole('button', { name: 'Browse demo songs', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Demo songs' }),
    play = (name: string) => modal.getByRole('button', { name: 'Listen to ' + name, exact: true });
  await page.route('**/examples/glass-voltage.mid', (r) => r.fulfill({ status: 404, body: '' }));
  await play('Glass Voltage').click();
  await expect(modal.getByRole('alert')).toContainText('Song preview unavailable');
  let unblock!: () => void;
  const wait = new Promise<void>((r) => {
    unblock = r;
  });
  await page.route('**/examples/midnight-switchboard.mid', async (route) => {
    await wait;
    await route.continue().catch(() => {});
  });
  await play('Midnight Switchboard').click();
  await expect(modal.getByText(/Preparing preview · Midnight Switchboard/)).toBeVisible();
  await play('Cathedral Relay').click();
  unblock();
  await expect(modal.getByText(/Playing preview · Cathedral Relay/)).toBeVisible();
  await expect(
    modal.getByRole('button', { name: 'Stop preview of Cathedral Relay' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(play('Midnight Switchboard')).toHaveAttribute('aria-pressed', 'false');
  await expect(modal.getByRole('alert')).toHaveCount(0);
  await modal.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Timeline', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Browse demo songs', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Browse demo songs', exact: true }).click();
  await expect(modal.getByRole('button', { name: 'Stop current demo preview' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
test('a preview ends and releases its private instrument graph after the advertised excerpt', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Browse demo songs', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Demo songs' });
  await modal.getByRole('button', { name: 'Listen to Open Circuit Rain' }).click();
  await expect(modal.getByText('Playing preview · Open Circuit Rain · 0:20')).toBeVisible();
  await expect(modal.getByRole('button', { name: 'Stop current demo preview' })).toHaveCount(0, {
    timeout: 25000,
  });
  await expect(modal.getByRole('button', { name: 'Listen to Open Circuit Rain' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});
