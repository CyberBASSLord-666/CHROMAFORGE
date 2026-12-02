import { expect, test, type Page, type Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { readMidi } from '../src/composer/midiImport';
import { dismissWavReceipt } from './wav-receipt';
async function download(page: Page, button: Locator) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  return { name: file.suggestedFilename(), bytes: await readFile((await file.path())!) };
}
test('capture an actual bar-quantized Session performance, replay/export its audio and MIDI, then undo and reopen exact take timing', async ({
  page,
}) => {
  const studio = emptyStudio(),
    track = newTrack('drums', 'Performance kit', FACTORY_PRESETS[0]);
  studio.scenes = [
    { id: 'lift', name: 'Lift', bars: 2 },
    { id: 'down', name: 'Down', bars: 2 },
  ];
  for (const [scene, note] of [
    ['lift', 36],
    ['down', 38],
  ] as const)
    track.clips[scene] = { kind: 'drums', beats: 8, hits: [{ beat: 0, note, velocity: 112 }] };
  studio.tracks = [track];
  const phrase = emptyPhrase();
  phrase.bpm = 240;
  const input = makeProject(
    'Live capture',
    FACTORY_PRESETS[0],
    phrase,
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.addInitScript((p) => {
    if (localStorage.getItem('chromaforge.last-session')) return;
    localStorage.setItem('chromaforge.last-session', 'scene-take');
    localStorage.setItem(
      'chromaforge.session.v1.scene-take',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, input);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  const openStudio = () => page.getByRole('button', { name: 'Studio', exact: true }).click();
  await openStudio();
  const region = page.getByRole('region', { name: 'Multitrack studio' }),
    button = (name: string) => region.getByRole('button', { name, exact: true }),
    capture = region.locator('.scene-capture');
  await capture.locator('summary').click();
  await button('Arm scene capture').click();
  await button('Launch Lift').click();
  await expect(region.getByText('Lift · Bar 1', { exact: true })).toBeVisible();
  await button('Launch Down').click();
  await expect(region.getByText('Queued · Down')).toBeVisible();
  await expect(region.getByText('Down · Bar 1', { exact: true })).toBeVisible();
  // Leave enough real sound after the bar line to hear the snare and verify a fractional stop.
  await page.waitForTimeout(260);
  await button('Finish scene capture').click();
  await expect(capture.getByText(/Take ready · 2 launches/)).toBeVisible();
  await button('Append captured take').click();
  await button('Arrange').click();
  const len = (i: number) => region.getByLabel('Pass length for section ' + i);
  await expect(len(1)).toHaveValue('4');
  const ending = await len(2).inputValue();
  expect(+ending).toBeGreaterThan(0.8);
  expect(+ending).toBeLessThan(4);
  await button('Undo Studio edit').click();
  await expect(len(1)).toHaveCount(0);
  await button('Redo Studio edit').click();
  await expect(len(2)).toHaveValue(ending);
  await button('Play arrangement').click();
  await expect(region.getByText('Arrangement live')).toBeVisible();
  // The captured final section can last under 300 ms at 240 BPM. Observe it
  // more frequently than the locator assertion's 500 ms polling backoff.
  await expect.poll(
    () => region.getByText('Down · Bar 1', { exact: true }).isVisible(),
    { intervals: [25], timeout: 5000, message: 'Replay reaches the captured Down section' },
  ).toBe(true);
  const exp = page.locator('.studio-exports');
  await exp.locator('summary').click();
  await exp.getByLabel('Effects tail').selectOption('0');
  const { bytes: wav, name } = await download(
    page,
    exp.getByRole('button', { name: 'Render WAV', exact: true }),
  );
  await dismissWavReceipt(page, name);
  const sr = wav.readUInt32LE(24),
    frames = wav.readUInt32LE(40) / 4;
  expect(Math.abs(frames - (sr * (4 + Number(ending))) / 4)).toBeLessThanOrEqual(1);
  for (const start of [0, 1]) {
    let peak = 0;
    for (let i = Math.ceil(sr * start); i < Math.min(frames, sr * (start + 0.09)); i++)
      peak = Math.max(peak, Math.abs(wav.readInt16LE(44 + i * 4)));
    expect(peak).toBeGreaterThan(100);
  }
  await exp.getByLabel('File to export').selectOption('midi');
  const midi = readMidi(
    (await download(page, exp.getByRole('button', { name: 'Export arrangement MIDI' }))).bytes,
  );
  expect(
    midi.parts
      .flatMap((p) => p.messages)
      .filter((m) => m.kind === 9 && m.b > 0)
      .map((m) => [m.beat, m.a, m.b]),
  ).toEqual([
    [0, 36, 112],
    [4, 38, 112],
  ]);
  expect(Math.abs(midi.beats - (4 + Number(ending)))).toBeLessThanOrEqual(0.5 / midi.ppq + 1e-8);
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Captured scene set');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /Captured scene set/ })).toBeVisible();
  await page.reload();
  await openStudio();
  await button('Arrange').click();
  await expect(len(1)).toHaveValue('4');
  await expect(len(2)).toHaveValue(ending);
  await len(2).fill('1.5');
  await len(2).press('Enter');
  await expect(len(2)).toHaveValue('1.5');
  await button('Undo Studio edit').click();
  await expect(len(2)).toHaveValue(ending);
});

test('capture independent clip launches and a per-track stop from Session into arrangement MIDI', async ({
  page,
}) => {
  const studio = emptyStudio();
  studio.scenes = [
    { id: 'first', name: 'First', bars: 1 },
    { id: 'answer', name: 'Reply', bars: 1 },
  ];
  for (const [name, scene, note] of [
    ['Kick', 'first', 36],
    ['Snare', 'answer', 38],
  ] as const) {
    const track = newTrack('drums', name, FACTORY_PRESETS[0]);
    track.id = name.toLowerCase();
    track.clips[scene] = {
      kind: 'drums',
      beats: 4,
      hits: [0, 1, 2, 3].map((beat) => ({ beat, note, velocity: 96 })),
    };
    studio.tracks.push(track);
  }
  const project = makeProject(
    'Two independent slots',
    FACTORY_PRESETS[0],
    { ...emptyPhrase(), bpm: 120 },
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'slot-capture');
    localStorage.setItem(
      'chromaforge.session.v1.slot-capture',
      JSON.stringify({ project: p, time: Date.now() }),
    );
  }, project);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const region = page.getByRole('region', { name: 'Multitrack studio' });
  const button = (name: string) => region.getByRole('button', { name, exact: true });
  const capture = region.locator('.scene-capture');
  await capture.locator('summary').click();
  await button('Arm scene capture').click();
  const kick = button('Launch Kick in First'),
    snare = button('Launch Snare in Reply');
  await kick.click();
  await expect(kick.locator('..')).toHaveClass(/is-playing/);
  await snare.click();
  await expect(snare.locator('..')).toHaveClass(/is-playing/);
  await button('Stop Kick on next bar').click();
  await expect(kick.locator('..')).not.toHaveClass(/is-playing/);
  await expect(snare.locator('..')).toHaveClass(/is-playing/);
  await button('Finish scene capture').click();
  await expect(capture.getByRole('status')).toContainText('3 slot/scene actions');
  await button('Append captured take').click();
  await button('Arrange').click();
  const exp = page.locator('.studio-exports');
  await exp.locator('summary').click();
  await exp.getByLabel('File to export').selectOption('midi');
  const midi = readMidi(
    (await download(page, exp.getByRole('button', { name: 'Export arrangement MIDI' }))).bytes,
  );
  const notes = midi.parts.flatMap((p) => p.messages).filter((m) => m.kind === 9 && m.b > 0);
  expect(notes.filter((m) => m.a === 36).map((m) => m.beat)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  expect(
    notes
      .filter((m) => m.a === 38)
      .map((m) => m.beat)
      .slice(0, 5),
  ).toEqual([4, 5, 6, 7, 8]);
});
