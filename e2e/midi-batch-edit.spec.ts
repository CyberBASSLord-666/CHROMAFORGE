import { test, expect, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { defaultMidiSettings } from '../src/midi/settings';
import { makeProject } from '../src/model/project';
import { FACTORY_PRESETS } from '../src/model/presets';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack } from '../src/studio/model';
import { readFile as decodeMidi } from '../tests/read-midi';

function project() {
  const studio = emptyStudio(),
    scene = studio.scenes[0];
  scene.name = 'Hook';
  scene.bars = 1;
  for (const [name, pitch] of [
    ['Bass', 48],
    ['Lead', 60],
    ['Harmony', 64],
  ] as const) {
    const track = newTrack('synth', name, FACTORY_PRESETS[0]),
      voice = { id: 'line', source: 'keys', note: pitch };
    track.clips[scene.id] = {
      kind: 'synth',
      phrase: {
        ...emptyPhrase(),
        bars: 1,
        layers: [
          {
            id: 'recording',
            events: [
              { beat: 0.5, event: { type: 'noteOn', ...voice, velocity: 64 / 127 } },
              {
                beat: 0.8,
                event: { type: 'noteExpression', ...voice, dimension: 'pressure', value: 0.6 },
              },
              { beat: 1.5, event: { type: 'noteOff', ...voice } },
            ],
          },
        ],
      },
    };
    studio.tracks.push(track);
  }
  studio.arrangement = [{ id: 'section', sceneId: scene.id, repeats: 2 }];
  studio.conductor = { tempo: [{ beat: 0, bpm: 120 }], meter: [], endBeat: 7.5 };
  return makeProject(
    'Hook variations',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
}
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
async function midi(p: Page) {
  const exports = p.locator('.studio-exports');
  if ((await exports.getAttribute('open')) === null) await exports.locator('summary').click();
  await exports.getByLabel('File to export').selectOption('midi');
  const [file] = await Promise.all([
    p.waitForEvent('download'),
    exports.getByRole('button', { name: 'Export arrangement MIDI' }).click(),
  ]);
  return readFile((await file.path())!);
}

test('batch-transpose two source clips, verify repeated MIDI attacks and paired releases, then undo and redo at phone width', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto('/?workspace=legacy');
  await button(page, 'Project').click();
  await page
    .getByLabel('Import project JSON')
    .setInputFiles({
      name: 'hook.chromaforge.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(project())),
    });
  await expect(page.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
  await button(page, 'Studio').click();
  const baseline = await midi(page);
  const pane = page.locator('details.clip-batch');
  await pane.locator('summary').first().click();
  await pane.getByRole('checkbox', { name: 'Lead · Hook' }).check();
  await pane.getByRole('checkbox', { name: 'Harmony · Hook' }).check();
  await pane.getByLabel('Transpose (semitones)', { exact: true }).fill('12');
  await pane.getByLabel('Note velocity (%)', { exact: true }).fill('125');
  await expect(pane.getByText('2 matching notes · 2 will change in 2 clips.')).toBeVisible();
  await pane.getByRole('button', { name: 'Apply to selected clips' }).click();
  await expect(pane.getByText(/Updated 2 notes across 2 clips/)).toBeVisible();
  const edited = await midi(page),
    data = decodeMidi(edited);
  for (const beat of [0.5, 4.5]) {
    const events = data.tracks.flat();
    const attacks = events.filter(
      (e) => e.tick === beat * data.ppq && e.status >> 4 === 9 && e.bytes[1] > 0,
    );
    expect(attacks.map((e) => e.bytes).sort((a, b) => a[0] - b[0])).toEqual([
      [48, 64],
      [72, 80],
      [76, 80],
    ]);
    const releases = events.filter(
      (e) =>
        e.tick === (beat + 1) * data.ppq &&
        (e.status >> 4 === 8 || (e.status >> 4 === 9 && !e.bytes[1])),
    );
    expect(releases.map((e) => e.bytes[0]).sort((a, b) => a - b)).toEqual([48, 72, 76]);
  }
  const end = data.tracks[0].at(-1)!.tick / data.ppq;
  expect(end).toBe(7.5);
  await button(page, 'Undo Studio edit').click();
  expect(await midi(page)).toEqual(baseline);
  await button(page, 'Redo Studio edit').click();
  expect(await midi(page)).toEqual(edited);
  const panel = await pane.boundingBox();
  expect(panel!.x).toBeGreaterThanOrEqual(0);
  expect(panel!.x + panel!.width).toBeLessThanOrEqual(321);
  await mkdir(info.outputDir, { recursive: true });
  await writeFile(info.outputPath('Hook-twelve-semitones.mid'), edited);
  await writeFile(
    info.outputPath('batch-midi-verification.json'),
    JSON.stringify(
      {
        width: 320,
        sourcesChanged: 2,
        lengthBeats: end,
        original: createHash('sha256').update(baseline).digest('hex'),
        edited: createHash('sha256').update(edited).digest('hex'),
        undoByteIdentical: true,
        redoByteIdentical: true,
      },
      null,
      2,
    ),
  );
});
