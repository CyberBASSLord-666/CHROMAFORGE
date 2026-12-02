import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject, parseProject } from '../src/model/index';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';

const desk = (page: Page) => page.getByRole('dialog', { name: 'Project desk' });
const browser = (page: Page) => page.getByRole('dialog', { name: 'Preset browser' });
async function openDesk(page: Page) {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  return desk(page);
}
async function exportJSON(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    desk(page).getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  const path = await download.path();
  if (!path) throw Error('Missing exported project');
  return {
    project: parseProject(await readFile(path, 'utf8')),
    name: download.suggestedFilename(),
  };
}

test('patch design, saved preset rename, duplication and deletion survive reload', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  await page.getByRole('button', { name: 'Sound design', exact: true }).click();
  await page
    .getByRole('group', { name: 'Oscillator A' })
    .getByLabel('Wave shape')
    .selectOption('square');
  await page.getByRole('button', { name: 'Mappings', exact: true }).click();
  await page
    .getByRole('group', { name: 'Heat', exact: true })
    .getByLabel('Destination')
    .selectOption('chorus');
  await page.getByRole('button', { name: 'Color', exact: true }).click();
  await page.getByRole('spinbutton', { name: 'C base hue in degrees', exact: true }).fill('143');
  await page.getByRole('button', { name: /Browse presets/ }).click();
  const rack = browser(page);
  await rack.getByRole('textbox', { name: 'Preset name' }).fill('Night shift');
  await rack.getByRole('button', { name: 'Save as user preset', exact: true }).click();
  await expect(rack.getByRole('status')).toContainText('Saved Night shift.');
  await rack.getByRole('textbox', { name: 'Preset name' }).fill('Night glass');
  await rack.getByRole('button', { name: 'Save changes' }).click();
  await rack.getByRole('button', { name: 'Duplicate' }).click();
  await expect(rack.getByRole('textbox', { name: 'Preset name' })).toHaveValue(
    'Night glass (copy)',
  );
  await rack.getByRole('button', { name: 'Delete', exact: true }).click();
  await rack.getByRole('button', { name: 'Delete preset', exact: true }).click();
  await rack.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: /Browse presets/ }).click();
  await rack.getByRole('button', { name: 'My presets' }).click();
  await expect(rack.locator('.cd-preset')).toHaveCount(1);
  await rack.locator('.cd-preset').filter({ hasText: 'Night glass' }).click();
  await rack.getByRole('button', { name: 'Done', exact: true }).click();
  const projectDesk = await openDesk(page);
  await projectDesk.getByLabel('Session name').fill('Midnight rehearsal');
  await projectDesk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(projectDesk.getByRole('button', { name: /Midnight rehearsal/ })).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('button', { name: /Browse presets, current preset Night glass/ }),
  ).toBeVisible();
  await openDesk(page);
  const transfer = await exportJSON(page);
  expect(transfer.name).toBe('Midnight-rehearsal.chromaforge.json');
  expect(transfer.project.patch.osc1).toBe('square');
  expect(transfer.project.patch.visual.pitchHues[0]).toBe(143);
  expect(transfer.project.patch.mappings.heat.target).toBe('chorus');
});

test('import restores phrase automation and maps, exports identical data, rejects damaged files atomically', async ({
  page,
}) => {
  await page.goto('/?workspace=legacy');
  const p = structuredClone(FACTORY_PRESETS[2]),
    phrase = emptyPhrase(),
    midi = defaultMidiSettings();
  p.visual.pitchHues[11] = 121;
  phrase.bars = 8;
  phrase.bpm = 143;
  phrase.layers = [
    {
      id: 'layer-alpha',
      events: [
        {
          beat: 0,
          event: { type: 'noteOn', source: 'midi-alpha', note: 64, id: 'k0', velocity: 0.78 },
        },
        { beat: 0.5, event: { type: 'sustain', source: 'midi-alpha', value: 1 } },
        { beat: 0.75, event: { type: 'bend', source: 'midi-alpha', value: -0.4 } },
        {
          beat: 1,
          event: { type: 'automation', source: 'midi-alpha', target: 'cutoff', value: 0.6 },
        },
        { beat: 1.25, event: { type: 'noteOff', source: 'midi-alpha', note: 64, id: 'k0' } },
        { beat: 2, event: { type: 'sustain', source: 'midi-alpha', value: 0 } },
      ],
    },
  ];
  midi.selectedId = 'simulated-alpha';
  midi.channel = 2;
  midi.profiles = [
    {
      id: 'simulated-alpha',
      name: 'Simulated keys',
      bindings: [
        {
          target: 'cutoff',
          channel: 2,
          cc: 18,
          min: 0.13,
          max: 0.88,
          inverted: true,
          pickup: true,
        },
      ],
    },
  ];
  const valid = makeProject('Portable colors', p, phrase, midi);
  const panel = await openDesk(page);
  const upload = (contents: string) =>
    panel.getByLabel('Import project JSON').setInputFiles({
      name: 'portable.chromaforge.json',
      mimeType: 'application/json',
      buffer: Buffer.from(contents),
    });
  await upload(JSON.stringify(valid));
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('spinbutton', { name: 'Tempo in BPM' })).toHaveValue('143');
  await expect(
    page.getByRole('button', { name: /Browse presets, current preset Glass Orchard/ }),
  ).toBeVisible();
  await openDesk(page);
  await upload(JSON.stringify({ ...valid, patch: { ...p, cutoff: 200000 } }));
  await expect(page.getByText(/Import failed.*Invalid cutoff/)).toBeVisible();
  await expect(panel.getByLabel('Session name')).toHaveValue('Portable colors');
  const { project } = await exportJSON(page);
  expect(project).toEqual(valid);
});
