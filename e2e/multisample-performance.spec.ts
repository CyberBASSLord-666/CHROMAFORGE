import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { recordedBankInfo } from '../src/model/recorded';
import { emptyStudio, newTrack } from '../src/studio/model';
import { dismissWavReceipt } from './wav-receipt';
import { recording } from './wav-spectrum';

const bank = recordedBankInfo('steel-session')!;
const files = new Set(bank.zones.flatMap((zone) => zone.files));
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function selectGuitar(page: Page) {
  await page.getByRole('button', { name: /Browse presets/ }).click();
  const browser = page.getByRole('dialog', { name: 'Preset browser' });
  await browser.getByLabel('Search presets').fill('recorded steel string');
  const guitar = browser.locator('.cd-preset').filter({ hasText: bank.name });
  await guitar.click();
  await browser.getByRole('button', { name: 'Done', exact: true }).click();
}

test('records a played guitar through the live keyboard and restores its source with the project', async ({
  page,
}) => {
  const fetched = new Set<string>();
  page.on('response', (response) => {
    if (response.ok())
      for (const file of files) if (response.url().endsWith('/' + file)) fetched.add(file);
  });
  await page.goto('./?workspace=legacy');
  await button(page, 'Start audio').click();
  await expect(button(page, 'Audio on')).toBeVisible();
  expect(fetched.size).toBe(0);
  await button(page, 'Learn').click();
  const lessons = page.getByRole('dialog', { name: 'Learn CHROMAFORGE' });
  await lessons.getByLabel('Search lessons').fill('multisample');
  await lessons
    .getByRole('button', { name: 'Start lesson: Play a recorded steel-string guitar' })
    .click();
  await selectGuitar(page);
  await expect(page.getByText('Recordings ready to play', { exact: true })).toBeVisible();
  expect(fetched.size).toBe(files.size);
  const coach = page.getByRole('region', { name: 'Lesson coach' });
  await expect(coach.getByRole('heading', { name: 'Try a soft attack' })).toBeVisible();
  await page.getByRole('slider', { name: 'Attack velocity' }).fill('32');
  await button(page, 'Record WAV').click();
  await page.keyboard.down('h');
  await expect(page.getByTestId('synth-voice-count')).toHaveText('1 voice');
  await page.waitForTimeout(240);
  await page.keyboard.up('h');
  await expect(coach.getByRole('heading', { name: 'Compare a firm attack' })).toBeVisible();
  await page.getByRole('slider', { name: 'Attack velocity' }).fill('112');
  await page.getByRole('slider', { name: 'Attack velocity' }).blur();
  await page.keyboard.down('h');
  await page.waitForTimeout(320);
  await page.keyboard.up('h');
  await expect(coach.getByRole('heading', { name: /Lesson complete/ })).toBeVisible();
  const take = await recording(page, button(page, 'Finish WAV'));
  expect(take(220)).toBeGreaterThan(0.006);
  expect(take(220)).toBeGreaterThan(2 * take(260));
  await button(page, 'Sound design').click();
  const instrument = page.getByRole('group', { name: 'Instrument source' });
  await expect(instrument.getByLabel('Sound source')).toHaveValue(bank.id);
  await instrument.getByText('Notes and velocity layers', { exact: true }).click();
  await expect(instrument).toContainText('48 recordings');
  await expect(instrument).toContainText('Soft · 1–48');
  await expect(instrument).toContainText('Hard · 97–127');
  await expect(page.getByRole('group', { name: 'Oscillator A', exact: true })).toHaveCount(0);
  await button(page, 'Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Guitar sketch');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /Guitar sketch/ })).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('button', { name: /Browse presets, current preset Session Steel/ }),
  ).toBeVisible();
  await button(page, 'Sound design').click();
  await expect(instrument.getByLabel('Sound source')).toHaveValue(bank.id);
});

test('a failed recording download can be retried and the player can switch back to oscillators', async ({
  page,
}) => {
  const wav = '**/' + bank.zones[0].files[0];
  await page.route(wav, (route) => route.fulfill({ status: 503, body: '' }));
  await page.goto('./?workspace=legacy');
  await button(page, 'Start audio').click();
  await expect(button(page, 'Audio on')).toBeVisible();
  await selectGuitar(page);
  await expect(page.locator('.recorded-status')).toContainText('503');
  await page.unroute(wav);
  await button(page, 'Retry instrument').click();
  await expect(page.getByText('Recordings ready to play', { exact: true })).toBeVisible();
  await button(page, 'Sound design').click();
  await page.getByRole('group', { name: 'Instrument source' }).getByLabel('Sound source').selectOption('');
  await expect(page.getByRole('group', { name: 'Oscillator A', exact: true })).toBeVisible();
  await expect(page.locator('.recorded-status')).toHaveCount(0);
});

test('Studio renders real alternating performances and velocity boundaries into a floating-point guitar stem', async ({
  page,
}) => {
  const guitar = FACTORY_PRESETS.find((p) => p.recordedBank === bank.id)!;
  const studio = emptyStudio(),
    scene = studio.scenes[0],
    phrase = emptyPhrase();
  const track = newTrack('synth', 'Guitar takes', {
    ...guitar,
    release: 0.012,
    reverb: 0,
    drive: 0,
    chorus: 0,
    delay: 0,
    cutoff: 17500,
    filterAmount: 0,
    velocitySensitivity: 0,
  });
  const velocities = [48, 48, 48, 49, 96, 97];
  phrase.bars = 2;
  phrase.layers = [
    {
      id: 'guitar',
      events: velocities.flatMap((velocity, beat) => [
        {
          beat,
          event: {
            type: 'noteOn' as const,
            note: 69,
            id: String(beat),
            source: 'keys',
            velocity: velocity / 127,
          },
        },
        {
          beat: beat + 0.6,
          event: { type: 'noteOff' as const, note: 69, id: String(beat), source: 'keys' },
        },
      ]),
    },
  ];
  track.clips[scene.id] = { kind: 'synth', phrase };
  studio.tracks = [track];
  studio.arrangement = [{ id: 'section', sceneId: scene.id, repeats: 1 }];
  studio.conductor = { tempo: [{ beat: 0, bpm: 120 }], meter: [], endBeat: 8 };
  const project = makeProject(
    'Guitar takes',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.addInitScript((data) => {
    localStorage.setItem('chromaforge.last-session', 'guitar');
    localStorage.setItem(
      'chromaforge.session.v1.guitar',
      JSON.stringify({ time: Date.now(), project: data }),
    );
  }, project);
  await page.goto('./?workspace=legacy');
  await button(page, 'Studio').click();
  await button(page, 'Arrange').click();
  const rack = page.locator('.studio-exports');
  await rack.locator('summary').click();
  await rack.getByLabel('File to export').selectOption('track');
  await rack.getByLabel('Effects tail').selectOption('0');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    rack.getByRole('button', { name: 'Render WAV', exact: true }).click(),
  ]);
  await dismissWavReceipt(page, download.suggestedFilename());
  const bytes = await readFile((await download.path())!);
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.readUInt16LE(20)).toBe(3);
  expect(bytes.readUInt16LE(34)).toBe(32);
  const rate = bytes.readUInt32LE(24),
    channels = bytes.readUInt16LE(22);
  function slice(beat: number) {
    const start = Math.round((0.5 * beat + 0.035) * rate);
    return Float64Array.from(
      { length: Math.floor(0.12 * rate) },
      (_, i) => bytes.readFloatLE(58 + channels * 4 * (start + i)),
    );
  }
  const sounds = velocities.map((_, i) => slice(i));
  const dot = (a: Float64Array, b: Float64Array) => a.reduce((sum, v, i) => sum + v * b[i], 0);
  const correlation = (a: number, b: number) =>
    dot(sounds[a], sounds[b]) / Math.sqrt(dot(sounds[a], sounds[a]) * dot(sounds[b], sounds[b]));
  for (const part of sounds)
    expect(Math.sqrt(dot(part, part) / part.length)).toBeGreaterThan(0.001);
  // A4 is recorded twice on different strings at each dynamic. The third soft attack
  // should reproduce the first, and each change of take or layer should change the waveform.
  expect(correlation(0, 2)).toBeGreaterThan(0.95);
  for (const [a, b] of [
    [0, 1],
    [0, 3],
    [3, 4],
    [4, 5],
  ])
    expect(Math.abs(correlation(a, b))).toBeLessThan(0.94);
});
