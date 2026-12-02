import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { Project } from '../src/model';

test('sound-design edits reach the faders and are written into the phrase', async ({ page }) => {
  await page.goto('/?workspace=legacy');
  await page.getByText('Virtual faders', { exact: true }).click();
  const strip = page.getByRole('slider', { name: 'Fader 5: Drive' });
  const initial = await strip.getAttribute('aria-valuetext');
  await page.getByRole('button', { name: 'Sound design', exact: true }).click();
  await page.getByRole('button', { name: 'Effects', exact: true }).click();
  const drive = page.getByRole('slider', { name: 'Drive amount', exact: true });
  const looper = page.getByRole('region', { name: 'Phrase looper' });
  await looper.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(looper.locator('.cf-loop-state')).toHaveText('Recording');
  await drive.press('End');
  await expect(strip).toHaveAttribute('aria-valuetext', '100%');
  await strip.press('Alt+Home');
  await expect(drive).toHaveAttribute('aria-valuetext', initial!);
  await looper.getByRole('button', { name: 'Stop phrase' }).click();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  const project = JSON.parse(await readFile((await file.path())!, 'utf8')) as Project;
  const moves = project.phrase.layers
    .flatMap((layer) => layer.events.map((item) => item.event))
    .filter((e) => e.type === 'automation' && e.target === 'drive');
  expect(moves).toContainEqual(expect.objectContaining({ value: 1 }));
  expect(moves.at(-1)).toMatchObject({ value: project.patch.drive });
});
