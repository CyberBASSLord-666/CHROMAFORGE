import { expect, test } from '@playwright/test';

test('keyboard phrase records, replays, accepts an overdub, and undoes the overdub', async ({
  page,
}) => {
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  const rack = page.getByRole('region', { name: 'Phrase looper' });
  const status = rack.locator('.cf-loop-state');
  await rack.getByLabel('Loop length').selectOption('1');
  await page.getByLabel('Tempo in BPM').fill('180');
  await page.getByLabel('Tempo in BPM').press('Enter');
  await rack.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(status).toHaveText('Recording');
  await page.keyboard.down('a');
  await expect(page.getByRole('button', { name: 'Play C3', exact: true })).toHaveClass(/lit/);
  await page.keyboard.up('a');
  await expect(rack.getByRole('img')).toHaveAccessibleName(/1 recorded note, 1 layer/);
  await rack.getByRole('button', { name: 'Stop phrase' }).click();
  await expect(status).toHaveText('Stopped');

  // Observe real note activity after a transport click and no keyboard input.
  await rack.getByRole('button', { name: 'Play phrase' }).click();
  await expect(status).toHaveText('Playing');
  await expect(page.getByRole('button', { name: 'Play C3', exact: true })).toHaveClass(/lit/, {
    timeout: 5000,
  });
  await rack.getByRole('button', { name: 'Stop phrase' }).click();

  await rack.getByRole('button', { name: 'Overdub', exact: true }).click();
  await expect(status).toHaveText('Overdubbing');
  await page.keyboard.down('d');
  await expect(page.getByRole('button', { name: 'Play E3', exact: true })).toHaveClass(/lit/);
  await page.keyboard.up('d');
  await expect(rack.getByRole('img')).toHaveAccessibleName(/2 recorded notes, 2 layers/);
  await rack.getByRole('button', { name: 'Undo last overdub' }).click();
  await expect(rack.getByRole('img')).toHaveAccessibleName(/1 recorded note, 1 layer/);
  await rack.getByRole('button', { name: 'Stop phrase' }).click();
  await rack.getByRole('button', { name: 'Clear phrase' }).click();
  await expect(rack.getByRole('img')).toHaveAccessibleName(/0 recorded notes, 0 layers/);
});
