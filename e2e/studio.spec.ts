import { dismissWavReceipt } from './wav-receipt';
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('starter song launches clips and scenes, records the studio mix, and retains arrangement and mixer edits', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  const button = (name: string) =>
    studio.getByRole('button', { name, exact: true });
  await button('Load demo').click();
  await button('Launch Subduction in Pulse').click();
  await expect(studio.locator('.studio-slot.is-playing')).toHaveCount(1);
  await button('Launch Lift').click();
  await expect(studio.getByText('Queued · Lift')).toBeVisible();
  await expect(studio.locator('.studio-slot.is-playing')).toHaveCount(3, {
    timeout: 6000,
  });
  await button('Mixer').click();
  await button('Solo Glass Orchard').click();
  await expect(button('Solo Glass Orchard')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await studio.getByRole('slider', { name: 'Glass Orchard pan' }).press('End');
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  // A complete pattern beat covers quiet gaps between the plucked attacks.
  await page.waitForTimeout(1200);
  const capturing = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Finish WAV', exact: true }).click();
  const recording = await capturing;
  const wave = await readFile((await recording.path())!);
  const left: number[] = [],
    right: number[] = [];
  for (let i = 44; i + 3 < wave.length; i += 4) {
    left.push(wave.readInt16LE(i));
    right.push(wave.readInt16LE(i + 2));
  }
  const energy = (samples: number[]) =>
    samples.reduce((a, n) => a + n * n, 0) / samples.length;
  expect(energy(right)).toBeGreaterThan(100);
  expect(energy(right)).toBeGreaterThan(energy(left) * 2);
  await dismissWavReceipt(page, recording.suggestedFilename());
  await button('Stop studio').click();
  await button('Arrange').click();
  await studio
    .getByLabel('Scene to arrange')
    .selectOption({ label: 'Afterglow' });
  await button('Add to arrangement').click();
  await studio.getByLabel('Repeats for section 5').selectOption('3');
  await button('Move section 5 up').click();
  await expect(studio.getByLabel('Repeats for section 4')).toHaveValue('3');
  await button('Play arrangement').click();
  await expect(studio.getByText('Arrangement live')).toBeVisible();
  await button('Stop studio').click();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Session multitrack');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(
    desk.getByRole('button', { name: /Session multitrack/ }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await button('Arrange').click();
  await expect(studio.getByLabel('Repeats for section 4')).toHaveValue('3');
  await button('Mixer').click();
  await expect(button('Solo Glass Orchard')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(
    studio.getByRole('slider', { name: 'Glass Orchard pan' }),
  ).toHaveValue('100');
});

test('blank studio accepts programmable drums and an embedded WAV clip and rejects a damaged file', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  const button = (name: string) =>
    studio.getByRole('button', { name, exact: true });
  await studio.getByLabel('New track type').selectOption('drums');
  await button('Add track').click();
  await button('Kick step 1').click();
  await button('Snare step 5').click();
  await expect(button('Kick step 1')).toHaveAttribute('aria-pressed', 'true');
  await studio.getByLabel('New track type').selectOption('sample');
  await button('Add track').click();
  const rate = 16000,
    frames = 1600,
    bytes = Buffer.alloc(44 + 2 * frames);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++)
    bytes.writeInt16LE(
      Math.round(8000 * Math.sin((i * 2 * Math.PI * 220) / rate)),
      44 + i * 2,
    );
  const chooseSample = async (name: string, buffer: Buffer) => {
    const [picker] = await Promise.all([
      page.waitForEvent('filechooser'),
      button('Import audio sample').click(),
    ]);
    await picker.setFiles({ name, mimeType: 'audio/wav', buffer });
  };
  await chooseSample('sine.wav', bytes);
  await expect(studio.locator('.studio-sample > p')).toHaveText('sine.wav');
  await button('Launch Sample 1 in Scene 1').click();
  await expect(studio.locator('.studio-slot.is-playing')).toHaveCount(1);
  await button('Stop studio').click();
  await chooseSample('invalid.wav', Buffer.from('invalid'));
  await expect(
    page.getByText(
      /could not read this sample|could not read the sample duration/i,
    ),
  ).toBeVisible();
  await expect(studio.locator('.studio-sample > p')).toHaveText('sine.wav');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const saving = page.waitForEvent('download');
  await page
    .getByRole('dialog', { name: 'Project desk' })
    .getByRole('button', { name: 'Export JSON' })
    .click();
  const data = JSON.parse(
    await readFile((await (await saving).path())!, 'utf8'),
  );
  expect(data.studio.assets[0].data).toBe(bytes.toString('base64'));
  expect(
    data.studio.tracks[0].clips[data.studio.scenes[0].id].steps[1][4],
  ).toBe(true);
});

test('a session clip opens in the actual piano roll and writes back to the original slot with Studio undo', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await studio.getByRole('button', { name: 'Load demo' }).click();
  const bass = studio.getByRole('button', { name: 'Edit Subduction in Pulse' });
  await expect(bass).toHaveText('7 notes');
  await bass.click();
  await studio.getByRole('button', { name: 'Edit in piano roll' }).click();
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await page.getByRole('button', { name: 'Save notes back to Studio' }).click();
  await expect(bass).toHaveText('8 notes');
  await studio.getByRole('button', { name: 'Undo Studio edit' }).click();
  await expect(bass).toHaveText('7 notes');
  await studio.getByRole('button', { name: 'Redo Studio edit' }).click();
  await expect(bass).toHaveText('8 notes');
});
