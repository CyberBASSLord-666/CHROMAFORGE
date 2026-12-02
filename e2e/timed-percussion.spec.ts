import { test, expect, type Page, type Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack, type TimedDrumClip } from '../src/studio/model';
import { dismissWavReceipt } from './wav-receipt';

function transients(wav: Buffer) {
  const floating = wav.readUInt16LE(20) === 3,
    rate = wav.readUInt32LE(24),
    offset = floating ? 58 : 44,
    stride = floating ? 8 : 4;
  const found: { at: number; peak: number }[] = [];
  let last = -Infinity;
  for (let i = offset; i < wav.length; i += stride) {
    const v = Math.abs(floating ? wav.readFloatLE(i) : wav.readInt16LE(i) / 32768);
    if (v < 0.002) continue;
    const t = (i - offset) / stride / rate;
    if (t - last > 0.18) found.push({ at: t, peak: v });
    found.at(-1)!.peak = Math.max(found.at(-1)!.peak, v);
    last = t;
  }
  return found;
}
async function download(page: Page, button: Locator) {
  const [d] = await Promise.all([page.waitForEvent('download'), button.click()]);
  await dismissWavReceipt(page, d.suggestedFilename());
  return readFile((await d.path())!);
}
test('off-grid GM hits retain edited velocities, repeat length and onset spacing in live master and isolated WAV', async ({
  page,
}) => {
  const s = emptyStudio(),
    scene = s.scenes[0],
    track = newTrack('drums', 'Late clave', FACTORY_PRESETS[0]);
  const clip: TimedDrumClip = {
    kind: 'drums',
    beats: 8,
    hits: [
      { beat: 0.302, note: 75, velocity: 32 },
      // Equal fractional-frame offsets isolate the velocity ratio from transient interpolation.
    { beat: 1.902, note: 75, velocity: 95 },
      { beat: 5.618, note: 56, velocity: 99 },
    ],
  };
  scene.bars = 2;
  track.clips[scene.id] = clip;
  s.tracks = [track];
  s.arrangement = [{ id: 'A', sceneId: scene.id, repeats: 1 }];
  const phrase = emptyPhrase();
  phrase.bpm = 120;
  const project = makeProject(
    'Timed percussion',
    FACTORY_PRESETS[0],
    phrase,
    defaultMidiSettings(),
    undefined,
    s,
  );
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'drum-probe');
    localStorage.setItem(
      'chromaforge.session.v1.drum-probe',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, project);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const region = page.getByRole('region', { name: 'Multitrack studio' }),
    editor = page.getByRole('region', { name: 'Timed percussion editor' });
  await expect(editor.getByLabel('Beat from start')).toHaveValue('0.302');
  await expect(editor.getByText('Claves', { exact: true })).toBeVisible();
  await expect(region.getByLabel('16-step drum sequencer')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Next hit' }).click();
  await editor.getByLabel('Hit velocity').fill('112');
  await editor.getByRole('button', { name: 'Apply hit' }).click();
  await region.getByRole('button', { name: 'Arrange', exact: true }).click();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await region.getByRole('button', { name: 'Play arrangement', exact: true }).click();
  await expect(region.getByText('Arrangement live')).toBeVisible();
  await page.waitForTimeout(3180);
  const live = transients(
    await download(page, page.getByRole('button', { name: 'Finish WAV', exact: true })),
  );
  expect(live).toHaveLength(3);
  for (const i of [1, 2])
    expect(live[i].at - live[0].at).toBeCloseTo((clip.hits[i].beat - clip.hits[0].beat) / 2, 2);
  expect(live[1].peak / live[0].peak).toBeGreaterThan(2.6);
  const exports = page.locator('.studio-exports');
  await exports.locator('summary').click();
  await exports.getByLabel('File to export').selectOption('track');
  await exports.getByLabel('Effects tail').selectOption('0');
  const stem = transients(
    await download(page, exports.getByRole('button', { name: 'Render WAV', exact: true })),
  );
  expect(stem).toHaveLength(3);
  for (let i = 0; i < 3; i++) {
    // The master and float stem both retain native compressor look-ahead.
    expect(stem[i].at).toBeCloseTo(clip.hits[i].beat / 2 + 0.006, 2);
  }
  expect(stem[1].peak / stem[0].peak).toBeCloseTo(112 / 32, 2);
});
