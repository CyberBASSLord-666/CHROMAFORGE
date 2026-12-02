import { LESSONS } from '../src/learn/lessons';
import { dismissWavReceipt } from './wav-receipt';
import { expect, test, type Page } from '@playwright/test';
import { encodeWav } from '../src/audio/wav';

const learn = (page: Page) => page.getByRole('button', { name: 'Learn', exact: true });
const library = (page: Page) => page.getByRole('dialog', { name: 'Learn CHROMAFORGE' });
const coach = (page: Page) => page.getByRole('region', { name: 'Lesson coach' });

test('dismissal persists; genuine playing completes the first lesson and replay preserves credit', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const invitation = page.getByRole('region', { name: 'Optional first lesson' });
  await invitation.getByRole('button', { name: 'Skip all tutorials' }).click();
  await expect(invitation).toHaveCount(0);
  await page.reload();
  await expect(invitation).toHaveCount(0);
  await learn(page).click();
  await library(page)
    .getByRole('button', { name: 'Start lesson: Play your first note', exact: true })
    .click();
  await expect(coach(page).getByRole('heading', { name: 'Start audio' })).toBeVisible();
  // Focusing the stage and editing its X parameter is real work, but unrelated
  // to starting audio. An unfinished step cannot be advanced by a Next button.
  await page.getByRole('group', { name: /XY performance surface/ }).press('ArrowRight');
  await expect(coach(page).getByRole('heading', { name: 'Start audio' })).toBeVisible();
  await expect(coach(page).getByRole('button', { name: 'Next step' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(coach(page).getByRole('heading', { name: 'Play one note' })).toBeVisible();
  await page.keyboard.press('a');
  await expect(coach(page).getByRole('heading', { name: 'Lesson complete' })).toBeVisible();
  await expect(coach(page)).toContainText('2 of 2 steps practiced.');
  await coach(page).getByRole('button', { name: 'Return to instrument' }).click();
  await learn(page).click();
  await expect(library(page)).toContainText(/1 of \d+ lessons practiced/);
  await library(page)
    .getByRole('button', { name: 'Replay lesson: Play your first note', exact: true })
    .click();
  await expect(coach(page).getByRole('heading', { name: 'Play one note' })).toBeVisible();
  await coach(page).getByRole('button', { name: 'Previous step' }).click();
  await expect(coach(page).getByRole('heading', { name: 'Start audio' })).toBeVisible();
  await coach(page).getByRole('button', { name: 'Next step' }).click();
  await coach(page).getByRole('button', { name: 'Pause and exit lesson' }).click();
  await page.reload();
  await expect(coach(page)).toHaveCount(0);
  await learn(page).click();
  await library(page)
    .getByRole('button', { name: 'Resume lesson: Play your first note', exact: true })
    .click();
  await expect(coach(page).getByRole('heading', { name: 'Play one note' })).toBeVisible();
});

test('mobile library filters, restores focus on Escape, and keeps skipped steps separate', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto('/?workspace=legacy');
  await learn(page).click();
  const desk = library(page);
  await desk.getByRole('button', { name: 'Studio', exact: true }).click();
  await expect(
    desk.getByRole('button', { name: /lesson: Launch, arrange and mix a scene/ }),
  ).toBeVisible();
  await expect(desk.getByRole('button', { name: /lesson: Play your first note/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(desk).toHaveCount(0);
  await expect(learn(page)).toBeFocused();
  await learn(page).click();
  await desk.getByRole('button', { name: 'Start lesson: Shape the spectral field' }).click();
  await coach(page).getByRole('button', { name: 'Skip step' }).click();
  await expect(coach(page).getByRole('heading', { name: 'Move across the field' })).toBeVisible();
  await page.getByRole('group', { name: /XY performance surface/ }).press('ArrowLeft');
  await expect(coach(page)).toContainText('1 of 2 steps practiced.');
  await expect(coach(page).getByRole('heading', { name: 'Lesson finished' })).toBeVisible();
  expect(await coach(page).evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(
    320,
  );
});

test('keyboard and pointer handbook transitions return to the control that originally opened the guides', async ({ page }) => {
  await page.goto('/?workspace=legacy');
  const handbook = page.getByRole('button', { name: 'Musician’s handbook', exact: true });
  await handbook.click();
  await page.getByRole('button', { name: 'Interactive lessons', exact: true }).click();
  await expect(library(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(handbook).toBeFocused();

  await learn(page).focus();
  await page.keyboard.press('Enter');
  await library(page).getByRole('button', { name: /handbook/i }).click();
  await page.getByRole('button', { name: 'Interactive lessons', exact: true }).click();
  await expect(library(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(learn(page)).toBeFocused();
});

test('sound library lesson follows actual filter, favorite and load inside the native instrument dialog', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await learn(page).click();
  await library(page).getByRole('button', { name: 'Start lesson: Find a sound' }).click();
  await coach(page).getByRole('button', { name: 'Show Preset browser' }).click();
  const browser = page.getByRole('dialog', { name: 'Preset browser' });
  const hint = browser.getByRole('complementary', { name: 'Current lesson step' });
  await expect(hint).toContainText('Narrow the library');
  await browser.getByLabel('Sound pack').selectOption({ label: 'Mainstage' });
  await expect(hint).toContainText('Keep a favorite');
  const result = browser.locator('.cd-preset').first();
  const presetName = await result.locator('strong').innerText();
  await browser.getByRole('button', { name: 'Favorite ' + presetName, exact: true }).click();
  await expect(hint).toContainText('Load a patch');
  await result.click();
  if (await browser.isVisible())
    await browser.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(coach(page).getByRole('heading', { name: 'Try the sound yourself' })).toBeVisible();
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  await page.keyboard.press('d');
  await expect(coach(page)).toContainText('4 of 4 steps practiced.');
});

test('studio coaching navigates to real scene, arrangement, mixer and song-export controls', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await learn(page).click();
  await library(page)
    .getByRole('button', { name: 'Start lesson: Launch, arrange and mix a scene' })
    .click();
  await coach(page).getByRole('button', { name: 'Show Session' }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await studio.getByRole('button', { name: 'Load demo', exact: true }).click();
  await studio.getByRole('button', { name: 'Launch Pulse', exact: true }).click();
  await expect(coach(page).getByRole('heading', { name: 'Build the song order' })).toBeVisible();
  await coach(page).getByRole('button', { name: 'Show Arrange' }).click();
  await studio.getByRole('button', { name: 'Add to arrangement', exact: true }).click();
  await coach(page).getByRole('button', { name: 'Show Mixer' }).click();
  await studio.getByRole('slider', { name: 'Glass Orchard pan' }).press('End');
  await expect(coach(page)).toContainText('3 of 3 steps practiced.');
  await coach(page).getByRole('button', { name: 'All lessons' }).click();
  await library(page)
    .getByRole('button', { name: 'Start lesson: Export a song or aligned stems' })
    .click();
  await coach(page).getByRole('button', { name: 'Show Export song' }).click();
  const song = page.locator('.studio-exports');
  await song.getByLabel('File to export').selectOption('midi');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    song.getByRole('button', { name: 'Export arrangement MIDI' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/arrangement\.mid$/);
  await expect(coach(page)).toContainText('1 of 1 steps practiced.');
});

test('a narrow-screen keyboard player can find, skip and resume a Timeline lesson', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/?workspace=legacy');
  await learn(page).press('Enter');
  const desk = library(page);
  await desk.getByRole('button', { name: 'Timeline', exact: true }).press('Space');
  const timelines = desk.getByRole('button', { name: /Start lesson:/ });
  await expect(timelines).toHaveCount(LESSONS.filter(lesson => lesson.group === 'Timeline').length);
  await desk
    .getByRole('button', { name: 'Start lesson: Fit a performance to the beat' })
    .press('Enter');
  await expect(
    coach(page).getByRole('heading', { name: 'Anchor a sound to a beat' }),
  ).toBeFocused();
  await coach(page).getByRole('button', { name: 'Show Timeline' }).press('Enter');
  await expect(page.locator('#learn-timeline')).toBeVisible();
  const sizes = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  expect(sizes.content).toBeLessThanOrEqual(sizes.viewport + 1);
  await coach(page).getByRole('button', { name: 'Skip step' }).press('Enter');
  await expect(coach(page).getByRole('heading', { name: 'Change the tempo map' })).toBeVisible();
  await coach(page).getByRole('button', { name: 'Pause and exit lesson' }).press('Space');
  await expect(learn(page)).toBeFocused();
  await page.reload();
  await learn(page).press('Enter');
  await library(page)
    .getByRole('button', { name: 'Resume lesson: Fit a performance to the beat' })
    .press('Enter');
  await expect(coach(page).getByRole('heading', { name: 'Change the tempo map' })).toBeFocused();
});

test('real synth print, source audition and WAV download complete the Timeline lessons', async ({
  page,
}) => {
  const startLesson = async (title: string) => {
    await learn(page).click();
    await library(page)
      .getByRole('button', { name: 'Start lesson: ' + title, exact: true })
      .click();
    await coach(page).getByRole('button', { name: 'Show Timeline' }).click();
  };
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  await startLesson('Record and hear a take');
  const timeline = page.getByRole('region', { name: 'Audio timeline', exact: true });
  const recorder = timeline.getByRole('region', { name: 'Timeline take recorder' });
  await recorder.getByLabel('Recording source').selectOption('print');
  await recorder.getByRole('button', { name: 'Enable input' }).click();
  await recorder.getByRole('button', { name: 'Record take' }).click();
  await expect(recorder.getByRole('button', { name: 'Finish take' })).toBeVisible();
  await page.keyboard.down('a');
  await expect
    .poll(async () =>
      Number(await recorder.getByRole('meter', { name: 'Input level' }).getAttribute('value')),
    )
    .toBeGreaterThan(-55);
  await page.keyboard.up('a');
  await recorder.getByRole('button', { name: 'Finish take' }).click();
  await expect(
    coach(page).getByRole('heading', { name: 'Check the recorded sound' }),
  ).toBeVisible();
  await recorder.getByRole('button', { name: 'Audition take' }).click();
  await expect(coach(page)).toContainText('2 of 2 steps practiced.');
  await startLesson('Export a timeline mix or stems');
  const output = timeline.getByRole('region', { name: 'Timeline export' });
  await output.getByLabel('Timeline export format').selectOption('track');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    output.getByRole('button', { name: 'Export timeline WAV' }).click(),
  ]);
  expect(file.suggestedFilename()).toMatch(/\.wav$/);
  await dismissWavReceipt(page, file.suggestedFilename());
  await expect(coach(page)).toContainText('1 of 1 steps practiced.');
});

test('comp, warp and tempo lessons credit edits that actually change an imported performance', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?workspace=legacy');
  const startLesson = async (name: string) => {
    await learn(page).click();
    await library(page)
      .getByRole('button', { name: 'Start lesson: ' + name, exact: true })
      .click();
    await coach(page).getByRole('button', { name: 'Show Timeline' }).click();
  };
  await startLesson('Build a comp from takes');
  const timeline = page.getByRole('region', { name: 'Audio timeline' });
  const pcm = new Int16Array(16000 * 2);
  for (let frame = 0; frame < pcm.length / 2; frame++) {
    pcm[2 * frame] = pcm[2 * frame + 1] = Math.round(
      4000 * Math.sin((2 * Math.PI * 220 * frame) / 8000),
    );
  }
  const wav = encodeWav([pcm.buffer], 8000);
  await timeline.getByLabel('Import timeline audio file').setInputFiles({
    name: 'Lesson take.wav',
    mimeType: 'audio/wav',
    buffer: Buffer.from(await wav.arrayBuffer()),
  });
  await timeline.getByLabel('Range start beat').fill('0');
  await timeline.getByLabel('Range end beat').fill('1');
  await timeline.getByRole('button', { name: 'Use take in range', exact: true }).click();
  await expect(coach(page)).toContainText('1 of 1 steps practiced.');
  await startLesson('Fit a performance to the beat');
  await timeline.locator('summary').filter({ hasText: 'Warp markers' }).click();
  await timeline.getByLabel('Take-relative beat').fill('1.25');
  await timeline.getByRole('spinbutton', { name: 'Source seconds', exact: true }).fill('0.5');
  await timeline.getByRole('button', { name: 'Add warp marker' }).click();
  await expect(coach(page).getByRole('heading', { name: 'Change the tempo map' })).toBeVisible();
  await timeline.locator('summary').filter({ hasText: 'Tempo map' }).click();
  await timeline.getByRole('button', { name: 'New tempo point' }).click();
  await timeline.getByLabel('Tempo beat').fill('4');
  await timeline.getByLabel('Tempo BPM').fill('92');
  await timeline.getByRole('button', { name: 'Add tempo point' }).click();
  await expect(coach(page)).toContainText('2 of 2 steps practiced.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
