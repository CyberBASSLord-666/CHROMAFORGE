import { test, expect, type Page, type Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
const library = (p: Page) => p.getByRole('dialog', { name: 'Learn CHROMAFORGE' });
const coach = (p: Page) => p.getByRole('region', { name: 'Lesson coach' });
function head(p: Page, name: string) {
  return expect(coach(p).getByRole('heading', { name, exact: true })).toBeVisible();
}
async function lesson(p: Page, title: string) {
  await button(p, 'Learn').click();
  await button(library(p), 'Start lesson: ' + title).click();
}

test.describe('phone learning', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 700 } });
  test('record a real chord, play the file, request a copy and continue to the next path lesson', async ({
    page, browserName,
  }) => {
    await page.goto('/?workspace=legacy');
    await button(page, 'Learn').tap();
    const desk = library(page);
    await desk.getByRole('combobox', { name: 'Learning path' }).selectOption('first-recording');
    expect(await desk.evaluate((d) => d.scrollWidth <= d.clientWidth + 1)).toBe(true);
    await button(desk, 'Start lesson: Make a WAV on your phone').tap();
    await button(page, 'Start audio').tap();
    await head(page, 'Start the stereo recorder');
    await button(page, 'Record WAV').tap();
    await head(page, 'Play a pad chord');
    const keys = page.getByRole('region', { name: 'Performance keyboard' });
    await button(keys, 'Pads').tap();
    const pad = keys.getByRole('button', { name: /^Pad 1,/ });
    await pad.scrollIntoViewIfNeeded();
    const box = await pad.boundingBox();
    if (!box) throw Error('Pad not visible');
    if (browserName === 'chromium') {
      const cdp = await page.context().newCDPSession(page);
      try {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
        });
        await head(page, 'Finish the take');
        await page.waitForTimeout(220);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } finally {
        await cdp.detach();
      }
    } else {
      // WebKit exposes a trusted touch tap. Use the instrument's pedal to hold
      // that tapped chord while the recording and coach both observe it.
      const pedal = button(keys, 'Sustain latch');
      await pedal.tap();
      await pad.tap();
      await head(page, 'Finish the take');
      await page.waitForTimeout(220);
      await pedal.tap();
    }
    const [first] = await Promise.all([
      page.waitForEvent('download'),
      button(page, 'Finish WAV').tap(),
    ]);
    const bytes = await readFile((await first.path())!);
    let peak = 0;
    for (let i = 44; i + 1 < bytes.length; i += 2)
      peak = Math.max(peak, Math.abs(bytes.readInt16LE(i)));
    expect(peak).toBeGreaterThan(1000);
    const receipt = page.getByRole('dialog', { name: 'Your WAV recording' }),
      hint = receipt.getByRole('complementary', { name: 'Current lesson step' });
    await expect(hint).toContainText('Listen to the file');
    const audio = receipt.getByLabel('WAV recording preview');
    await audio.evaluate((v: HTMLAudioElement) => v.play());
    await expect(hint).toContainText('Request your copy');
    const [again] = await Promise.all([
      page.waitForEvent('download'),
      receipt.getByRole('link', { name: 'Download WAV' }).tap(),
    ]);
    expect(await readFile((await again.path())!)).toEqual(bytes);
    await button(receipt, 'Close dialog').tap();
    await expect(coach(page)).toContainText('6 of 6 steps practiced.');
    await button(coach(page), 'Next lesson · Find a sound').tap();
    await head(page, 'Narrow the library');
    await page.reload();
    await head(page, 'Narrow the library');
  });
});

test('search lessons and help with musical aliases, keyboard navigation and a recoverable empty result', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?workspace=legacy');
  await button(page, 'Learn').click();
  const desk = library(page),
    search = desk.getByRole('searchbox', { name: 'Search lessons' });
  await search.fill('mixdown');
  await search.press('ArrowDown');
  await expect(button(desk, 'Start lesson: Balance a mix and deliver a stem')).toBeFocused();
  await search.fill('wobblynonexistent');
  await expect(desk.getByRole('status')).toHaveText('0 lessons found');
  await button(desk, 'Clear filters').click();
  await search.fill('missing download');
  await button(desk, 'Search handbook').click();
  const book = page.getByRole('dialog', { name: 'Musician’s handbook' }),
    find = book.getByRole('searchbox', { name: 'Search handbook' });
  await expect(find).toHaveValue('missing download');
  await expect(book.getByRole('article')).toContainText(
    'Find a missing recording or silent output',
  );
  await find.fill('pitch map');
  await find.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(
    book.getByRole('heading', { name: 'Choose a field view while playing' }),
  ).toBeFocused();
  await expect(book.getByRole('article')).toContainText('Oscilloscope');
  expect(await book.evaluate((d) => d.scrollWidth <= d.clientWidth + 1)).toBe(true);
});

test('a hardware lesson waits for pickup, then tracks a fresh note from the simulated keyboard', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const input = Object.assign(new EventTarget(), {
      id: 'course-keys',
      type: 'input',
      name: 'Practice Korg',
      state: 'connected',
      open: async () => {},
      close: async () => {},
    });
    const access = Object.assign(new EventTarget(), {
      inputs: new Map([[input.id, input]]),
      outputs: new Map(),
    });
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      value: async () => access,
      configurable: true,
    });
    window.addEventListener('practice-midi', (e) =>
      input.dispatchEvent(
        Object.assign(new Event('midimessage'), {
          data: new Uint8Array((e as CustomEvent<number[]>).detail),
        }),
      ),
    );
  });
  const send = (data: number[]) =>
    page.evaluate(
      (bytes) => window.dispatchEvent(new CustomEvent('practice-midi', { detail: bytes })),
      data,
    );
  await page.goto('/?workspace=legacy');
  await button(page, 'Start audio').click();
  await lesson(page, 'Map a controller knob by ear');
  await button(page, 'Connect MIDI').click();
  const midi = page.getByRole('dialog', { name: 'MIDI connections' }),
    hint = midi.getByRole('complementary', { name: 'Current lesson step' });
  await expect(midi).toContainText('WAITING FOR INPUT');
  await send([0x90, 60, 80]);
  await send([0x80, 60, 0]);
  await expect(hint).toContainText('Bind one knob');
  await button(midi, 'Learn').click();
  await send([0xb0, 74, 0]);
  await expect(hint).toContainText('Cross the pickup point');
  await send([0xb0, 74, 1]);
  await expect(hint).toContainText('Cross the pickup point');
  await send([0xb0, 74, 127]);
  await expect(hint).toContainText('Play the change');
  await button(midi, 'Close dialog').click();
  await send([0x90, 64, 76]);
  await send([0x80, 64, 0]);
  await expect(coach(page)).toContainText('4 of 4 steps practiced.');
});

test('a producer adjusts a real FM envelope, saves a project, and receives credit only for a processed single stem', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await button(page, 'Start audio').click();
  await lesson(page, 'Design a playable FM bell');
  await button(coach(page), 'Show Sound design').click();
  await page
    .getByRole('group', { name: 'Oscillator A', exact: true })
    .getByRole('combobox')
    .selectOption('fm');
  await button(page, 'Porcelain bell').click();
  await head(page, 'Shape the envelope');
  await button(page, 'Envelopes').click();
  await page.getByRole('slider', { name: 'Release', exact: true }).press('ArrowRight');
  await head(page, 'Play the bell');
  await button(coach(page), 'Show Performance').click();
  await page.keyboard.press('a');
  await head(page, 'Save your instrument');
  await button(coach(page), 'Show Project desk').click();
  const project = page.getByRole('dialog', { name: 'Project desk' });
  await project.getByLabel('Session name').fill('Porcelain study');
  await button(project, 'Save project').click();
  await button(project, 'Close dialog').click();
  await expect(coach(page)).toContainText('4 of 4 steps practiced.');
  await button(page, 'Studio').click();
  await button(page, 'Load demo').click();
  await lesson(page, 'Balance a mix and deliver a stem');
  await button(coach(page), 'Show Arrange').click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await button(studio, 'Play arrangement').click();
  await head(page, 'Balance one channel');
  await button(coach(page), 'Show Mixer').click();
  const channel = studio.locator('article.studio-strip').first();
  const track = await channel.locator(':scope > strong').innerText();
  await channel.getByRole('slider', { name: track + ' level', exact: true }).press('ArrowLeft');
  await head(page, 'Shape that channel');
  await channel.getByLabel('Channel devices for ' + track, { exact: true }).click();
  const compressor = channel.getByRole('checkbox', { name: 'Compressor on ' + track, exact: true });
  await expect(compressor).not.toBeChecked();
  await compressor.check();
  await expect(compressor).toBeChecked();
  await head(page, 'Export the processed track');
  // Enabling the native channel compressor changes the alignment plan. The
  // transport stops intentionally, and the processed song must restart cleanly.
  await expect(button(studio, 'Stop studio')).toBeDisabled();
  await expect(studio.locator('.studio-mode')).toHaveText('Stopped');
  await expect(studio.getByRole('alert')).toHaveText(
    'Insert latency changed. Playback stopped at the current beat; restart to use the new alignment.',
  );
  await button(studio, 'Arrange').click();
  await button(studio, 'Play arrangement').click();
  await expect(studio.locator('.studio-mode')).toHaveText('Arrangement live');
  await expect(button(studio, 'Stop studio')).toBeEnabled();
  await expect(studio.getByRole('alert')).toHaveCount(0);
  await button(studio, 'Mixer').click();
  await channel.getByLabel('Channel devices for ' + track, { exact: true }).click();
  await expect(compressor).toBeChecked();
  await button(studio, 'Stop studio').click();
  await expect(studio.locator('.studio-mode')).toHaveText('Stopped');
  await button(coach(page), 'Show Export song').click();
  const out = page.locator('#learn-song-export');
  await out.getByLabel('File to export').selectOption('midi');
  await Promise.all([
    page.waitForEvent('download'),
    button(out, 'Export arrangement MIDI').click(),
  ]);
  await head(page, 'Export the processed track');
  await out.getByLabel('File to export').selectOption('track');
  await out.getByLabel('Effects tail').selectOption('0');
  const [stem] = await Promise.all([
    page.waitForEvent('download'),
    button(out, 'Render WAV').click(),
  ]);
  const bytes = await readFile((await stem.path())!);
  expect(bytes.readUInt16LE(20)).toBe(3);
  expect(bytes.readUInt16LE(34)).toBe(32);
  await button(page.getByRole('dialog', { name: 'Your WAV recording' }), 'Close dialog').click();
  await expect(coach(page)).toContainText('4 of 4 steps practiced.');
});

test('make a melody and drum arrangement from a blank project, then add and export a real automation point', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await button(page, 'Start audio').click();
  await lesson(page, 'Build a two-track song from scratch');
  await button(coach(page), 'Show Pattern maker').click();
  const source = page.locator('#clip-sources');
  await expect(source).toHaveAttribute('open', '');
  await source.getByRole('combobox', { name: /Pattern length/ }).selectOption('2');
  await button(source, 'Prepare pattern').click();
  await head(page, 'Generate the melody');
  await button(source, 'Load into looper').click();
  await head(page, 'Accent one note');
  await button(coach(page), 'Show Phrase editor').click();
  const roll = page.locator('.phrase-editor');
  await roll.getByLabel('Velocity · MIDI').fill('110');
  await button(roll, 'Apply note').click();
  await head(page, 'Copy your melody to a track');
  await button(coach(page), 'Show Session').click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  const track = studio.getByLabel('New track type');
  await track.selectOption('synth');
  await button(studio, 'Add track').click();
  await button(studio, 'Copy instrument phrase + sound').click();
  await head(page, 'Program a drum hit');
  await track.selectOption('drums');
  await button(studio, 'Add track').click();
  await button(studio, 'Kick step 1').click();
  await head(page, 'Launch the scene with drums');
  await button(studio, 'Clap step 5').click();
  await button(studio, 'Launch Scene 1').click();
  await head(page, 'Set the song order');
  await button(studio, 'Stop studio').click();
  await button(coach(page), 'Show Arrange').click();
  await button(studio, 'Add to arrangement').click();
  await head(page, 'Render the song');
  await button(coach(page), 'Show Export song').click();
  const out = page.locator('#learn-song-export');
  await out.getByLabel('Effects tail').selectOption('0');
  const [mix] = await Promise.all([
    page.waitForEvent('download'),
    button(out, 'Render WAV').click(),
  ]);
  const mixBytes = await readFile((await mix.path())!);
  expect(mixBytes.readUInt16LE(20)).toBe(1);
  expect(mixBytes.readUInt16LE(34)).toBe(16);
  await button(page.getByRole('dialog', { name: 'Your WAV recording' }), 'Close dialog').click();
  await expect(coach(page)).toContainText('7 of 7 steps practiced.');
  await lesson(page, 'Draw expression into a phrase');
  await button(coach(page), 'Show Phrase editor').click();
  await button(roll, 'Add note').click();
  await head(page, 'Write a control point');
  await button(roll, 'Automation').click();
  await roll.getByRole('combobox', { name: 'Automation lane', exact: true }).selectOption('mod');
  await button(roll, 'Add point').click();
  await head(page, 'Hear the gesture repeat');
  const loop = page.getByRole('region', { name: 'Phrase looper' });
  await button(loop, 'Play phrase').click();
  await head(page, 'Keep the editable performance');
  await button(loop, 'Stop phrase').click();
  const [midi] = await Promise.all([
    page.waitForEvent('download'),
    button(loop, 'Export MIDI').click(),
  ]);
  const bytes = await readFile((await midi.path())!);
  expect(bytes.toString('ascii', 0, 4)).toBe('MThd');
  await expect(coach(page)).toContainText('4 of 4 steps practiced.');
});

test('a keyboard player practices both take backup and drum-pad tone using the same real WAV', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  page.on('download', () => page.bringToFront());
  await page.goto('/?workspace=legacy');
  await button(page, 'Start audio').click();
  await button(page, 'Record WAV').click();
  await page.keyboard.down('g');
  try {
    await expect(page.getByTestId('synth-voice-count')).toHaveText('1 voice');
    await page.waitForTimeout(250);
  } finally {
    await page.keyboard.up('g');
  }
  const [take] = await Promise.all([page.waitForEvent('download'), button(page, 'Finish WAV').click()]);
  const wav = await readFile((await take.path())!);
  expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
  const receipt = page.getByRole('dialog', { name: 'Your WAV recording' });
  await expect(receipt.getByText(/You can reopen this recording from Project/i)).toBeVisible();
  await button(receipt, 'Close dialog').click();

  await lesson(page, 'Back up a WAV with its collection');
  await button(coach(page), 'Show Recordings').click();
  const shelf = page.getByRole('dialog', { name: 'Recordings', exact: true });
  const hint = shelf.getByRole('complementary', { name: 'Current lesson step' });
  await expect(hint).toContainText('Give the take a collection');
  const collections = shelf.getByRole('button', { name: /^Collections for / });
  await collections.press('Enter');
  await shelf.getByLabel('New collection name').fill('Drum practice');
  await button(shelf, 'Create and add item').click();
  await expect(hint).toContainText('Keep a portable copy');
  await button(shelf, 'Done with collections').click();
  // Closing restores the opening button's focus on the next animation frame.
  await expect(collections).toBeFocused();
  const [backup] = await Promise.all([page.waitForEvent('download'), shelf.getByRole('button', { name: /^Back up / }).press('Enter')]);
  await expect(hint).toContainText('Restore and verify the take');
  await shelf.getByText('Move a recording to another browser', { exact: true }).click();
  await shelf.getByLabel('Import recording backup').setInputFiles((await backup.path())!);
  await expect(hint).toContainText('3 of 3 steps practiced.');
  await button(shelf, 'Close dialog').click();

  await lesson(page, 'Pan and filter one drum pad');
  await button(coach(page), 'Show Session').click();
  await page.getByLabel('New track type').selectOption('drums');
  await button(page, 'Add track').click();
  const rack = page.locator('details.drum-rack');
  await rack.locator(':scope > summary').click();
  await rack.getByLabel('Drum pad MIDI key').selectOption('38');
  const pad = button(rack, 'Play drum pad 38');
  // A factory pad does not complete the custom sample lesson.
  await pad.press('Space');
  await head(page, 'Hear the original sample');
  await rack.getByLabel('Load drum pad sample file').setInputFiles({ name: 'Practice.wav', mimeType: 'audio/wav', buffer: wav });
  const pan = rack.getByLabel('Pad pan (%)', { exact: true });
  await expect(pan).toBeVisible();
  await pad.press('Space');
  await head(page, 'Move the hit to one side');
  await pan.fill('-65');
  await pan.press('Enter');
  await head(page, 'Soften the attack');
  await rack.getByLabel('Enable pad low-pass filter').check();
  await head(page, 'Soften the attack');
  const cutoff = rack.getByLabel('Pad cutoff (Hz)', { exact: true });
  await cutoff.fill('900');
  await cutoff.press('Enter');
  await head(page, 'Hear the shaped pad');
  await pad.press('Space');
  await expect(coach(page)).toContainText('4 of 4 steps practiced.');
});
