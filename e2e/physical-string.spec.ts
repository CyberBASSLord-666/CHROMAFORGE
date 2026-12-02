import { expect, test } from '@playwright/test';
import { FACTORY_PRESETS, makeProject, type Patch } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { recording } from './wav-spectrum';

test('physical string in either oscillator reaches a real keyboard recording and an offline Studio stem with timed decay automation', async ({
  page,
}) => {
  const physical = FACTORY_PRESETS.find((p) => p.name === 'Cedar Fingerstyle')!;
  const patch: Patch = {
    ...physical,
    osc1: 'sine',
    osc2: 'sine',
    mix: 0,
    tune1: 0,
    tune2: 0,
    detune: 0,
    cutoff: 12000,
    filterAmount: 0,
    stringDamping: 0.17,
    stringSympathy: 0,
    stringDecay: 3.2,
    release: 0.02,
    delay: 0,
    reverb: 0,
    chorus: 0,
    drive: 0,
  };
  const studio = emptyStudio(),
    scene = studio.scenes[0];
  const phrase = emptyPhrase();
  phrase.bars = 1;
  phrase.layers = [
    {
      id: 'study',
      events: [
        { beat: 0, event: { type: 'noteOn', note: 45, source: 'string', id: '1', velocity: 0.9 } },
        { beat: 0.75, event: { type: 'noteOff', note: 45, source: 'string', id: '1' } },
        { beat: 1, event: { type: 'noteOn', note: 57, source: 'string', id: '2', velocity: 0.9 } },
        { beat: 1.75, event: { type: 'noteOff', note: 57, source: 'string', id: '2' } },
        {
          beat: 2,
          event: { type: 'automation', target: 'stringDecay', source: 'string', value: 0 },
        },
        { beat: 2, event: { type: 'noteOn', note: 69, source: 'string', id: '3', velocity: 0.9 } },
        { beat: 3.75, event: { type: 'noteOff', note: 69, source: 'string', id: '3' } },
      ],
    },
  ];
  const t = newTrack('synth', 'Hammer study', {
    ...patch,
    osc2: 'string',
    mix: 1,
    stringExciter: 'hammer',
  });
  t.clips[scene.id] = { kind: 'synth', phrase };
  studio.tracks = [t];
  studio.arrangement = [{ id: 'study', sceneId: scene.id, repeats: 1 }];
  studio.conductor = { tempo: [{ beat: 0, bpm: 120 }], meter: [], endBeat: 4 };
  const project = makeProject(
    'String study',
    patch,
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.addInitScript((s) => {
    localStorage.setItem('chromaforge.last-session', 'study');
    localStorage.setItem(
      'chromaforge.session.v1.study',
      JSON.stringify({ time: Date.now(), project: s }),
    );
  }, project);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Audio on', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sound design', exact: true }).click();
  await page
    .getByRole('group', { name: 'Oscillator A', exact: true })
    .getByLabel('Wave shape')
    .selectOption('string');
  const group = page.getByRole('group', { name: 'Modeled string', exact: true });
  await group.getByLabel('Excitation').selectOption('pick');
  await group.getByLabel('Strike position', { exact: true }).fill('.12');
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await page.keyboard.down('h');
  await expect(page.getByTestId('synth-voice-count')).toHaveText('1 voice');
  await page.waitForTimeout(420);
  await page.keyboard.up('h');
  const live = await recording(page, page.getByRole('button', { name: 'Finish WAV', exact: true }));
  expect(live(220)).toBeGreaterThan(0.014);
  expect(live(440)).toBeGreaterThan(0.003);
  expect(live(220)).toBeGreaterThan(8 * live(260));
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const region = page.getByRole('region', { name: 'Multitrack studio' });
  await region.getByRole('button', { name: 'Arrange', exact: true }).click();
  const rack = page.locator('.studio-exports');
  await rack.locator('summary').click();
  await rack.getByLabel('File to export').selectOption('track');
  await rack.getByLabel('Effects tail').selectOption('0');
  const stem = await recording(page, rack.getByRole('button', { name: 'Render WAV', exact: true }));
  expect(stem(110, 0.04, 0.34)).toBeGreaterThan(0.01);
  expect(stem(220, 0.54, 0.85)).toBeGreaterThan(0.009);
  expect(stem(440, 1.005, 1.18)).toBeGreaterThan(0.004);
  expect(stem(440, 1.65, 1.84)).toBeLessThan(0.0002);
});
