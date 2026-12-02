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
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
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
  });
});

async function audition(page: Page, name: string) {
  const pool = await openGroove(page);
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
  }, initial);
  await page.goto('/?workspace=legacy');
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
  const original = await audition(page, 'Hear original'),
    grooved = await audition(page, 'Hear groove');
  expect(original[1].at - original[0].at).toBeCloseTo(0.25, 5);
  expect(grooved[1].at - grooved[0].at).toBeCloseTo(0.3125, 5);
  expect(original[1].velocity).toBeCloseTo(0.4);
  expect(grooved[1].velocity).toBeCloseTo(0.92);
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

test('a saved timing variation spreads a chord, keeps its gates and accents, and repeats after undo', async ({
  page,
}) => {
  const phrase = emptyPhrase();
  const layer = {
    id: 'human',
    events: notes('players', [1, 1, 1, 1], [0.45, 0.5, 0.55, 0.6]).sort((a, b) => a.beat - b.beat),
  };
  phrase.layers = [layer];
  const initial = makeProject('Room feel', FACTORY_PRESETS[0], phrase, defaultMidiSettings());
  await page.addInitScript((p) => {
    if (!sessionStorage.getItem('human:seed')) {
      localStorage.setItem('chromaforge.last-session', 'human-e2e');
      localStorage.setItem(
        'chromaforge.session.v1.human-e2e',
        JSON.stringify({ time: Date.now(), project: p }),
      );
      sessionStorage.setItem('human:seed', 'yes');
    }
  }, initial);
  await page.goto('/?workspace=legacy');
  const pool = await openGroove(page);
  await pool.getByLabel('Groove name').fill('Four players');
  await pool.getByRole('button', { name: 'Extract groove' }).click();
  await pool.getByRole('slider', { name: 'Groove timing amount' }).fill('0');
  await pool.getByRole('slider', { name: 'Groove timing randomness' }).fill('80');
  await pool.getByLabel('Groove variation seed').fill('42');
  await pool.getByRole('button', { name: 'Next variation' }).click();
  await expect(pool.getByLabel('Groove variation seed')).toHaveValue('43');
  await pool.getByRole('button', { name: 'Preview note changes' }).click();
  const preview = await currentProject(page);
  expect(preview.phrase).toEqual(initial.phrase);
  expect(preview.grooves?.[0].randomTiming).toEqual({ amount: 80, seed: 43 });
  const sounded = (await audition(page, 'Hear groove')).sort((a, b) => a.at - b.at);
  const apply = pool.getByRole('button', { name: 'Apply groove', exact: true });
  await apply.click();
  const notesAfter = (await currentProject(page)).phrase.layers[0].events;
  const ons = notesAfter.filter((n) => n.event.type === 'noteOn');
  expect(new Set(ons.map((n) => n.beat)).size).toBe(4);
  ons
    .sort((a, b) => a.beat - b.beat)
    .forEach(({ beat }, i) => {
      expect(sounded[i].at - sounded[0].at).toBeCloseTo(
        ((beat - ons[0].beat) * 60) / phrase.bpm,
        6,
      );
    });
  for (const { beat, event } of ons) {
    if (event.type !== 'noteOn') throw Error('Expected note-on');
    const off = notesAfter.find((n) => n.event.type === 'noteOff' && n.event.id === event.id);
    expect(off!.beat - beat).toBeCloseTo(0.1875, 7);
    expect(event.velocity).toBeCloseTo(0.45 + (event.note - 60) * 0.05);
  }
  await page.getByLabel('Undo phrase edit').click();
  await apply.click();
  expect((await currentProject(page)).phrase.layers[0].events).toEqual(notesAfter);
});
