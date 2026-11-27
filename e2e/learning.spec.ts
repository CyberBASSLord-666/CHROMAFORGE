import { expect, test, type Page } from '@playwright/test';

const learn = (page: Page) => page.getByRole('button', { name: 'Learn', exact: true });
const library = (page: Page) => page.getByRole('dialog', { name: 'Learn CHROMAFORGE' });
const coach = (page: Page) => page.getByRole('region', { name: 'Lesson coach' });

test('dismissal persists; genuine playing completes the first lesson and replay preserves credit', async ({
  page,
}) => {
  await page.goto('/');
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
  await page.goto('/');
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

test('sound library lesson follows actual filter, favorite and load inside the native instrument dialog', async ({
  page,
}) => {
  await page.goto('/');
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
  await page.goto('/');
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
