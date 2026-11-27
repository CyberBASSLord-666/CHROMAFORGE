import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject, type Project } from '../src/model';
import { emptyPhrase, type TimedEvent } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';

function notes(source: string, times: number[], levels: number[]): TimedEvent[] {
  return times.flatMap((beat, i) => {
    const key = { source, id: source + i, note: 60 + i };
    return [
      { beat, event: { ...key, type: 'noteOn', velocity: levels[i] } },
      { beat: beat + 0.1875, event: { ...key, type: 'noteOff' } },
    ] as TimedEvent[];
  });
}
async function desk(page: Page) {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  return page.getByRole('dialog', { name: 'Project desk' });
}
async function currentProject(page: Page): Promise<Project> {
  const panel = await desk(page);
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: /Export JSON/ }).click();
  const p = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  await panel.getByRole('button', { name: 'Close dialog' }).click();
  return p;
}
async function openGroove(page: Page) {
  const editor = page.locator('.phrase-editor');
  if (!(await editor.evaluate((el) => (el as HTMLDetailsElement).open)))
    await editor.locator(':scope > summary').click();
  const pool = editor.locator('.pe-grooves');
  if (!(await pool.evaluate((el) => (el as HTMLDetailsElement).open)))
    await pool.locator(':scope > summary').click();
  return pool;
}
type Attack = { at: number; velocity: number };
declare global {
  interface Window {
    grooveProbe: { attacks: Attack[]; meter?: AnalyserNode };
  }
}
test('extracts a device and project groove, hears actual A/B, commits and undoes a single edit, restores a saved project and a newer draft', async ({
  page,
}) => {
  const phrase = emptyPhrase();
  phrase.layers = [
    {
      id: 'take',
      events: [
        ...notes('pocket', [0, 0.625, 1, 1.625], [0.75, 0.92, 0.7, 0.6]),
        ...notes('straight', [0, 0.5, 1, 1.5], [0.4, 0.4, 0.4, 0.4]),
        { beat: 0.125, event: { type: 'sustain', source: 'straight', value: 1 } },
        { beat: 2, event: { type: 'sustain', source: 'straight', value: 0 } },
      ].sort((a, b) => a.beat - b.beat) as TimedEvent[],
    },
  ];
  const initial = makeProject('Groove source', FACTORY_PRESETS[0], phrase, defaultMidiSettings());
  await page.addInitScript((p) => {
    if (!sessionStorage.getItem('groove:seed')) {
      localStorage.setItem('chromaforge.last-session', 'groove-e2e');
      localStorage.setItem(
        'chromaforge.session.v1.groove-e2e',
        JSON.stringify({ time: Date.now(), project: p }),
      );
      sessionStorage.setItem('groove:seed', 'done');
    }
    const probe: Window['grooveProbe'] = (window.grooveProbe = { attacks: [] });
    const original = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (message: unknown, ...rest: unknown[]) {
      const m = message as {
        event?: { source: string; type: string; velocity: number };
        at: number;
      };
      if (m?.event?.source === 'audition' && m.event.type === 'noteOn')
        probe.attacks.push({ at: m.at, velocity: m.event.velocity });
      return Reflect.apply(original, this, [message, ...rest]);
    };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (...args: unknown[]) {
      if (this instanceof WaveShaperNode && args[0] instanceof AudioDestinationNode) {
        probe.meter = this.context.createAnalyser();
        Reflect.apply(connect, this, [probe.meter]);
      }
      return Reflect.apply(connect, this, args);
    } as typeof connect;
  }, initial);
  await page.goto('/');
  let pool = await openGroove(page);
  await page.getByLabel('Editor source').selectOption('pocket');
  await pool.getByLabel('Groove name').fill('After midnight');
  await pool.getByRole('button', { name: 'Extract groove' }).click();
  await pool.getByText('Grooves on this device', { exact: true }).click();
  await pool.getByRole('button', { name: 'Keep project groove on device' }).click();
  await expect(pool.getByLabel('Device groove')).toContainText('After midnight');
  await page.getByLabel('Editor source').selectOption('straight');
  await pool.getByRole('slider', { name: 'Groove velocity amount' }).press('End');
  await pool.getByRole('button', { name: 'Preview note changes' }).click();
  await expect(pool.getByRole('button', { name: 'Hide groove preview' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const sample = async (name: string) => {
    await page.evaluate(() => {
      window.grooveProbe.attacks = [];
    });
    await pool.getByRole('button', { name, exact: true }).click();
    await page.waitForFunction(() => {
      const p = window.grooveProbe;
      if (!p.meter || p.attacks.length !== 4) return false;
      const data = new Float32Array(p.meter.fftSize);
      p.meter.getFloatTimeDomainData(data);
      return data.some((v) => Math.abs(v) > 0.001);
    });
    return page.evaluate(() => window.grooveProbe.attacks);
  };
  const original = await sample('Hear original'),
    audition = await sample('Hear groove');
  expect(original[1].at - original[0].at).toBeCloseTo(0.25, 5);
  expect(audition[1].at - audition[0].at).toBeCloseTo(0.3125, 5);
  expect(original[1].velocity).toBeCloseTo(0.4);
  expect(audition[1].velocity).toBeCloseTo(0.92);
  expect((await currentProject(page)).phrase).toEqual(initial.phrase);
  await pool.getByRole('button', { name: 'Apply groove' }).click();
  const changed = await currentProject(page);
  const target = changed.phrase.layers[0].events.filter((v) => v.event.source === 'straight');
  expect(target.filter((v) => v.event.type === 'noteOn').map((v) => v.beat)).toEqual([
    0, 0.625, 1, 1.625,
  ]);
  expect(target.filter((v) => v.event.type === 'noteOff').map((v) => v.beat)).toEqual([
    0.1875, 0.8125, 1.1875, 1.8125,
  ]);
  expect(target.filter((v) => v.event.type === 'sustain')).toEqual(
    phrase.layers[0].events.filter((v) => v.event.type === 'sustain'),
  );
  expect(changed.version).toBe(7);
  await page.getByLabel('Undo phrase edit').click();
  expect((await currentProject(page)).phrase).toEqual(initial.phrase);
  await page.getByLabel('Redo phrase edit').click();
  expect((await currentProject(page)).phrase).toEqual(changed.phrase);
  let panel = await desk(page);
  await panel.getByLabel('Session name').fill('Saved pocket');
  await panel.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(panel.getByRole('button', { name: /Saved pocket/ })).toBeVisible();
  await page.reload();
  pool = await openGroove(page);
  await expect(pool.getByLabel('Project groove')).toContainText('After midnight');
  expect((await currentProject(page)).phrase).toEqual(changed.phrase);
  await pool.getByLabel('Groove name').fill('Unreleased pocket');
  await pool.getByText('Manage project groove', { exact: true }).click();
  await pool.getByRole('button', { name: 'Rename to entered name' }).click();
  panel = await desk(page);
  await expect(
    panel.getByRole('region', { name: 'Draft recovery' }).getByRole('status'),
  ).toContainText('Draft saved');
  await page.reload();
  panel = await desk(page);
  await panel
    .getByRole('group', { name: 'Draft Saved pocket', exact: true })
    .getByRole('button', { name: 'Restore draft' })
    .click();
  pool = await openGroove(page);
  await expect(pool.getByLabel('Project groove')).toContainText('Unreleased pocket');
  await pool.getByText('Manage project groove', { exact: true }).click();
  await pool.getByRole('button', { name: 'Remove project groove' }).click();
  await pool.getByText('Grooves on this device', { exact: true }).click();
  await pool.getByRole('button', { name: 'Add device groove to project' }).click();
  await expect(pool.getByLabel('Project groove')).toContainText('After midnight');
});
