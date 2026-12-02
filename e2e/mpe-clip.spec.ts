import { expect, test } from '@playwright/test';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack } from '../src/studio/model';
import { recording } from './wav-spectrum';

test('edit one finger of a chord, reopen its project and measure both independent pitches in the downloaded WAV', async ({
  page,
}) => {
  const patch = {
    ...FACTORY_PRESETS[0],
    osc1: 'sine' as const,
    osc2: 'sine' as const,
    mode: 'poly' as const,
    tune1: 0,
    tune2: 0,
    detune: 0,
    mix: 0,
    sub: 0,
    noise: 0,
    drive: 0,
    chorus: 0,
    delay: 0,
    reverb: 0,
    attack: 0.002,
    decay: 0.025,
    sustain: 1,
    release: 0.008,
    cutoff: 16000,
    resonance: 0.7,
    filterAmount: 0,
    lfoDepth: 0,
    volume: 0.72,
  };
  const phrase = emptyPhrase();
  phrase.bars = 1;
  phrase.layers = [
    {
      id: 'duet',
      events: [
        ...[57, 64].map((note) => ({
          beat: 0,
          event: { type: 'noteOn' as const, id: 'n' + note, note, source: 'keys', velocity: 0.8 },
        })),
        ...[57, 64].map((note) => ({
          beat: 3,
          event: { type: 'noteOff' as const, id: 'n' + note, note, source: 'keys' },
        })),
      ],
    },
  ];
  const studio = emptyStudio();
  studio.scenes[0].bars = 1;
  studio.tracks = [newTrack('synth', 'Two voices', patch)];
  studio.arrangement = [{ id: 'take', sceneId: studio.scenes[0].id, repeats: 1 }];
  const project = makeProject(
    'Expression test',
    patch,
    phrase,
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.addInitScript((p) => {
    if (localStorage.getItem('chromaforge.last-session')) return;
    localStorage.setItem('chromaforge.last-session', 'mpe-clip');
    localStorage.setItem(
      'chromaforge.session.v1.mpe-clip',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, project);

  await page.goto('/?workspace=legacy');
  const editor = page.locator('.phrase-editor');
  await editor.locator(':scope > summary').click();
  await editor.getByText('Per-note expression · A3', { exact: true }).click();
  const panel = editor.locator('.note-expression');
  await panel.getByLabel('Time from attack (beats)').fill('1');
  await panel.getByLabel('Pitch bend (semitones)').fill('12');
  await panel.getByRole('button', { name: 'Add expression point' }).click();
  await expect(panel.getByRole('img')).toHaveAccessibleName(/1 point/);
  await editor.getByRole('button', { name: 'Next note' }).click();
  await expect(panel.getByRole('img')).toHaveAccessibleName(/0 points/);
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const rack = page.getByRole('region', { name: 'Multitrack studio' });
  await rack.getByRole('button', { name: 'Copy instrument phrase + sound' }).click();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Two voices archive');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /Two voices archive/ })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await rack.getByRole('button', { name: 'Arrange', exact: true }).click();
  const output = page.locator('.studio-exports');
  await output.locator('summary').click();
  await output.getByLabel('File to export').selectOption('track');
  await output.getByLabel('Effects tail').selectOption('0');
  const amplitude = await recording(
    page,
    output.getByRole('button', { name: 'Render WAV', exact: true }),
  );
  // Around the 0.5-second point, A3 goes to A4 while E4 remains stationary.
  expect(amplitude(220, 0.14, 0.45)).toBeGreaterThan(0.02);
  expect(amplitude(440, 0.75, 1.35)).toBeGreaterThan(0.02);
  expect(amplitude(220, 0.75, 1.35)).toBeLessThan(amplitude(440, 0.75, 1.35) * 0.18);
  expect(amplitude(329.63, 0.14, 0.45)).toBeGreaterThan(0.02);
  expect(amplitude(329.63, 0.75, 1.35)).toBeGreaterThan(0.02);
  expect(amplitude(659.26, 0.75, 1.35)).toBeLessThan(amplitude(329.63, 0.75, 1.35) * 0.18);
});

test.describe('compact touch editor', () => {
  test.use({ viewport: { width: 320, height: 740 }, hasTouch: true });
  test('adds and removes an independent slide point without horizontal overflow', async ({
    page,
  }) => {
    await page.goto('/?workspace=legacy');
    const editor = page.locator('.phrase-editor');
    await editor.locator(':scope > summary').tap();
    await editor.getByRole('button', { name: 'Add note', exact: true }).tap();
    const panel = editor.locator('.note-expression');
    await panel.locator('summary').tap();
    await panel.getByLabel('Per-note expression lane').selectOption('slide');
    await panel.getByLabel('Time from attack (beats)').fill('0.125');
    await panel.getByLabel('Slide (0–1)').fill('0.8');
    await panel.getByRole('button', { name: 'Add expression point' }).tap();
    await expect(panel.getByRole('img')).toHaveAccessibleName(/1 point/);
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await panel.getByRole('button', { name: 'Delete expression point' }).tap();
    await expect(panel.getByRole('img')).toHaveAccessibleName(/0 points/);
  });
});
