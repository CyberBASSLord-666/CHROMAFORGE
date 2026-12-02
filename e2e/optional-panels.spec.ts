import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { recording } from './wav-spectrum';

const projectDeskChunk = /\/assets\/ProjectDesk-[^/?]+\.js(?:\?.*)?$/;

async function tabsStayInside(page: Page, dialog: Locator) {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press(key);
      expect(await dialog.evaluate((element) => element.contains(document.activeElement)), key)
        .toBe(true);
    }
  }
}

test('cold Project loading loops keyboard focus and restores it through nested dialogs', async ({
  page,
}) => {
  const requested: string[] = [], uncaught: string[] = [];
  let release!: () => void;
  const withheld = new Promise<void>((resolve) => { release = resolve; });
  page.on('pageerror', (error) => uncaught.push(error.message));
  await page.route(projectDeskChunk, async (route) => {
    requested.push(route.request().url());
    await withheld;
    await route.continue();
  });
  try {
    await page.goto('/?workspace=legacy');
    expect(requested).toHaveLength(0);
    const trigger = page.getByRole('button', { name: 'Project', exact: true });
    await trigger.focus();
    await trigger.press('Enter');
    const desk = page.getByRole('dialog', { name: 'Project desk', exact: true });
    const close = desk.getByRole('button', { name: 'Close dialog', exact: true });
    await expect(desk).toBeVisible();
    await expect(desk.getByRole('status').filter({ hasText: 'Opening Project desk' })).toBeVisible();
    await expect(desk.getByLabel('Session name')).toHaveCount(0);
    await expect(close).toBeFocused();
    await expect.poll(() => requested.length).toBe(1);
    // The body cannot load until release(): these assertions exercise the shell.
    await tabsStayInside(page, desk);
    await page.keyboard.press('Escape');
    await expect(desk).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await trigger.press('Enter');
    await expect(desk.getByRole('status').filter({ hasText: 'Opening Project desk' })).toBeVisible();
    await tabsStayInside(page, desk);
    expect(requested, 'Reopening shares the pending lazy import').toHaveLength(1);
    release();
    const name = desk.getByLabel('Session name');
    await expect(name).toBeVisible();
    await name.fill('Keyboard focus survived loading');
    await expect(name).toHaveValue('Keyboard focus survived loading');
    await tabsStayInside(page, desk);

    // The export helper clicks a body-mounted download link while this native
    // modal stays open. Focus containment must not cancel that default action.
    const [exported] = await Promise.all([
      page.waitForEvent('download'),
      desk.getByRole('button', { name: 'Export JSON', exact: true }).click(),
    ]);
    expect(await exported.failure()).toBeNull();
    expect(exported.suggestedFilename()).toBe('Keyboard-focus-survived-loading.chromaforge.json');
    const exportedPath = await exported.path();
    expect(exportedPath).not.toBeNull();
    expect(JSON.parse(await readFile(exportedPath!, 'utf8'))).toMatchObject({
      format: 'chromaforge.project', name: 'Keyboard focus survived loading',
    });
    await expect(desk).toBeVisible();
    await tabsStayInside(page, desk);

    // Bundle construction also awaits the package module and document hashing
    // before reaching the same download helper. Exercise that asynchronous path.
    const [bundle] = await Promise.all([
      page.waitForEvent('download'),
      desk.getByRole('button', { name: 'Export project bundle', exact: true }).click(),
    ]);
    expect(await bundle.failure()).toBeNull();
    expect(bundle.suggestedFilename()).toBe('Keyboard-focus-survived-loading.chromaforge');
    const bundlePath = await bundle.path();
    expect(bundlePath).not.toBeNull();
    const members = unzipSync(await readFile(bundlePath!));
    expect(members['manifest.json']).toBeDefined();
    expect(members['project.json']).toBeDefined();
    expect(JSON.parse(Buffer.from(members['manifest.json']).toString('utf8'))).toMatchObject({
      format: 'chromaforge.package', version: 1,
    });
    expect(JSON.parse(Buffer.from(members['project.json']).toString('utf8'))).toMatchObject({
      format: 'chromaforge.project', name: 'Keyboard focus survived loading',
    });
    await expect(desk).toBeVisible();
    await tabsStayInside(page, desk);

    const recordings = desk.getByRole('button', { name: 'Recordings', exact: true });
    await recordings.focus();
    await recordings.press('Enter');
    const nested = page.getByRole('dialog', { name: 'Recordings', exact: true });
    await expect(nested).toBeVisible();
    await tabsStayInside(page, nested);
    await page.keyboard.press('Escape');
    await expect(nested).toHaveCount(0);
    await expect(desk).toBeVisible();
    await expect(recordings).toBeFocused();
    await tabsStayInside(page, desk);

    const bounds = await desk.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThan(5);
    await page.mouse.click(5, 5);
    await expect(desk).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(uncaught).toEqual([]);
  } finally {
    release();
  }
});

test('a failed Project desk chunk stays local while the original phrase keeps sounding', async ({
  page,
}) => {
  const phrase = emptyPhrase();
  phrase.bars = 8;
  phrase.bpm = 30;
  // The original note lasts 62 seconds, longer than this test's deadline. Opening
  // a dialog releases computer-keyboard notes, so use an independent looper source.
  phrase.layers = [{
    id: 'continuous-tone',
    events: [
      { beat: 0, event: { type: 'noteOn', source: 'fixture', id: 'tone', note: 48, velocity: 0.75 } },
      { beat: 31, event: { type: 'noteOff', source: 'fixture', id: 'tone', note: 48 } },
    ],
  }];
  const patch = {
    ...FACTORY_PRESETS[0],
    osc1: 'sine' as const,
    mix: 0,
    detune: 0,
    sub: 0,
    noise: 0,
    drive: 0,
    chorus: 0,
    delay: 0,
    reverb: 0,
    attack: 0.003,
    decay: 0.01,
    sustain: 0.8,
    release: 0.015,
    lfoDepth: 0,
    volume: 0.6,
  };
  // Seed before navigation so ProjectDesk has never been requested or cached.
  await page.addInitScript((project) => {
    localStorage.setItem('chromaforge.last-session', 'optional-panel');
    localStorage.setItem(
      'chromaforge.session.v1.optional-panel',
      JSON.stringify({ time: Date.now(), project }),
    );
  }, makeProject('Playing through a panel failure', patch, phrase, defaultMidiSettings()));

  const aborted: string[] = [];
  const uncaught: string[] = [];
  page.on('pageerror', (error) => uncaught.push(error.message));
  await page.route(projectDeskChunk, async (route) => {
    aborted.push(route.request().url());
    await route.abort('failed');
  });
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  const audioOn = page.getByRole('button', { name: 'Audio on', exact: true });
  await expect(audioOn).toBeVisible();
  const looper = page.getByRole('region', { name: 'Phrase looper' });
  const status = looper.locator('.cf-loop-state');
  const voices = page.getByTestId('synth-voice-count');
  await looper.getByRole('button', { name: 'Play phrase', exact: true }).click();
  await expect(status).toHaveText('Playing');
  await expect(voices).toHaveText('1 voice');
  expect(aborted, 'ProjectDesk must remain unloaded until its first open').toHaveLength(0);

  const projectButton = page.getByRole('button', { name: 'Project', exact: true });
  await projectButton.focus();
  await projectButton.click();
  const desk = page.getByRole('dialog', { name: 'Project desk', exact: true });
  await expect(desk).toBeVisible();
  await expect(desk.getByRole('alert')).toContainText('Project desk could not be opened.');
  await expect(desk.getByLabel('Session name')).toHaveCount(0);
  expect(aborted, 'The real production lazy module must be the rejected request').toHaveLength(1);
  await expect(page.locator('#instrument-startup')).toBeHidden();
  await expect(page.getByRole('heading', { name: 'The instrument could not open' })).toHaveCount(0);
  const close = desk.getByRole('button', { name: 'Close dialog', exact: true });
  await expect(close).toBeEnabled();
  await tabsStayInside(page, desk);
  await close.focus();
  await expect(close).toBeFocused();
  await close.press('Enter');
  await expect(desk).toHaveCount(0);
  await expect(projectButton).toBeFocused();
  await expect(audioOn).toBeVisible();
  await expect(status).toHaveText('Playing');
  await expect(voices).toHaveText('1 voice');

  // Record only after rejection. No new note, transport start or audio-start
  // command occurs: audible C3 must come from the already-running phrase.
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  const finish = page.getByRole('button', { name: 'Finish WAV', exact: true });
  await expect(finish).toBeVisible();
  await page.waitForTimeout(350);
  const amplitude = await recording(page, finish);
  expect(amplitude(440 * 2 ** ((48 - 69) / 12)), 'Original C3 remains audible after lazy-load failure')
    .toBeGreaterThan(0.01);
  await expect(status).toHaveText('Playing');
  await looper.getByRole('button', { name: 'Stop phrase', exact: true }).click();
  await expect(status).toHaveText('Stopped');
  await expect(voices).toHaveText('0 voices');
  await expect(page.locator('#instrument-startup')).toBeHidden();
  expect(aborted).toHaveLength(1);
  expect(uncaught, 'The optional failure must never reach the root error handler').toEqual([]);
});
