import { expect, test } from '@playwright/test';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { recording } from './wav-spectrum';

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
  await page.route(/\/assets\/ProjectDesk-[^/?]+\.js(?:\?.*)?$/, async (route) => {
    aborted.push(route.request().url());
    await route.abort('failed');
  });
  await page.goto('/');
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
