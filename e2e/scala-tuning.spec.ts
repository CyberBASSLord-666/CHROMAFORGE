import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { equalTemperament, readKeyboardMap } from '../src/model/tuning';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack } from '../src/studio/model';
import { dismissWavReceipt } from './wav-receipt';

function notesInWave(bytes: Buffer) {
  const rate = bytes.readUInt32LE(24),
    stride = bytes.readUInt16LE(32),
    float = bytes.readUInt16LE(20) === 3;
  let data = 12;
  while (data + 8 <= bytes.length && bytes.toString('ascii', data, data + 4) !== 'data') {
    const size = bytes.readUInt32LE(data + 4);
    data += 8 + size + (size % 2);
  }
  expect(data + 8).toBeLessThan(bytes.length);
  const start = data + 8,
    length = Math.floor(bytes.readUInt32LE(data + 4) / stride);
  const at = (i: number) =>
    float ? bytes.readFloatLE(start + i * stride) : bytes.readInt16LE(start + i * stride) / 32768;
  // Isolate the three played notes using silence, then measure periods in the middle of each note.
  const tones: { start: number; end: number }[] = [];
  for (let i = 0; i < length; i++)
    if (Math.abs(at(i)) > 0.004) {
      const last = tones.at(-1);
      if (last && i - last.end < rate * 0.035) last.end = i;
      else tones.push({ start: i, end: i });
    }
  return tones
    .filter((t) => t.end - t.start > 0.09 * rate)
    .map((t) => {
      const margin = Math.floor((t.end - t.start) * 0.2);
      const edges: number[] = [];
      for (let i = t.start + margin; i < t.end - margin; i++) {
        const a = at(i - 1),
          b = at(i);
        if (a <= 0 && b > 0) edges.push(i - 1 - a / (b - a));
      }
      expect(edges.length).toBeGreaterThan(8);
      return (rate * (edges.length - 1)) / (edges.at(-1)! - edges[0]);
    });
}
async function readRecording(page: Page, button: Locator) {
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  const bytes = await readFile((await download.path())!);
  await dismissWavReceipt(page, download.suggestedFilename());
  return notesInWave(bytes);
}
for (const period of [2, 3])
  test(
    'Scala ' + period + ':1 repeat preserves reference pitch and reaches exported WAV',
    async ({ page }) => {
      const patch = {
        ...FACTORY_PRESETS[0],
        osc1: 'sine' as const,
        osc2: 'sine' as const,
        mode: 'poly' as const,
        tune1: 0,
        tune2: 0,
        detune: 0,
        mix: 0,
        sub: 0,
        noise: 0,
        drive: 0,
        chorus: 0,
        delay: 0,
        reverb: 0,
        attack: 0.002,
        decay: 0.025,
        sustain: 1,
        release: 0.008,
        cutoff: 16000,
        resonance: 0.7,
        filterAmount: 0,
        lfoDepth: 0,
        volume: 0.72,
      };
      const phrase = emptyPhrase();
      phrase.bars = 1;
      phrase.layers = [
        {
          id: 'melody',
          events: [48, 49, 50].flatMap((note, i) => [
            {
              beat: i,
              event: {
                type: 'noteOn' as const,
                note,
                id: 'n' + i,
                source: 'tuning',
                velocity: 0.85,
              },
            },
            {
              beat: i + 0.65,
              event: { type: 'noteOff' as const, note, id: 'n' + i, source: 'tuning' },
            },
          ]),
        },
      ];
      const studio = emptyStudio();
      studio.scenes[0].bars = 1;
      studio.tracks = [newTrack('synth', 'Scale lead', patch)];
      studio.arrangement = [{ id: 'run', sceneId: studio.scenes[0].id, repeats: 1 }];
      const project = makeProject(
        'Tuning session',
        patch,
        phrase,
        defaultMidiSettings(),
        undefined,
        studio,
      );
      await page.addInitScript((p) => {
        if (localStorage.getItem('chromaforge.last-session')) return;
        localStorage.setItem('chromaforge.last-session', 'tune');
        localStorage.setItem(
          'chromaforge.session.v1.tune',
          JSON.stringify({ time: Date.now(), project: p }),
        );
      }, project);
      await page.goto('/?workspace=legacy');
      await page.getByRole('button', { name: 'Start audio', exact: true }).click();
      await page.getByRole('button', { name: 'Sound design', exact: true }).click();
      await page.getByRole('button', { name: 'Tuning', exact: true }).click();
      const panel = page.getByRole('group', { name: 'Keyboard tuning' });
      await panel.getByLabel('Reference MIDI note').fill('48');
      await panel.getByLabel('Reference frequency (Hz)').fill('240');
      await panel.getByRole('button', { name: 'Apply reference' }).click();
      const file = panel.getByLabel('Scala tuning file');
      const name = 'Test scale ' + period;
      await file.setInputFiles({
        name: 'original.scl',
        mimeType: 'text/plain',
        buffer: Buffer.from(name + '\n2\n3/2\n' + period + '/1\n'),
      });
      await expect(panel.getByRole('heading', { name })).toBeVisible();
      await file.setInputFiles({
        name: 'invalid.scl',
        mimeType: 'text/plain',
        buffer: Buffer.from('Bad\n2\n3/2\n5/0\n'),
      });
      await expect(panel.getByRole('alert')).toContainText('Invalid degree 2');
      await expect(panel.getByRole('heading', { name })).toBeVisible();
      const expected = [240, 360, period * 240];
      function check(actual: number[]) {
        expect(actual).toHaveLength(3);
        actual.forEach((f, i) =>
          expect(Math.abs(f - expected[i]), actual.join(', ')).toBeLessThan(1),
        );
      }
      if (period === 3) {
        await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
        for (const key of ['a', 'w', 's']) {
          await page.keyboard.down(key);
          await expect(page.locator('footer').getByText('1 voice', { exact: true })).toBeVisible();
          await page.waitForTimeout(220);
          await page.keyboard.up(key);
          await page.waitForTimeout(170);
        }
        check(
          await readRecording(page, page.getByRole('button', { name: 'Finish WAV', exact: true })),
        );
      }
      await page.getByRole('button', { name: /Browse presets/ }).click();
      const browser = page.getByRole('dialog', { name: 'Preset browser' });
      await browser.getByLabel('Preset name').fill('Scale patch ' + period);
      await browser.getByRole('button', { name: 'Save as user preset' }).click();
      await expect(
        browser.getByText('Saved Scale patch ' + period + '.', { exact: true }),
      ).toBeVisible();
      await browser.getByRole('button', { name: 'Close dialog' }).click();
      await page.getByRole('button', { name: 'Studio', exact: true }).click();
      const rack = page.getByRole('region', { name: 'Multitrack studio' });
      await rack.getByRole('button', { name: 'Copy instrument phrase + sound' }).click();
      await page.getByRole('button', { name: 'Project', exact: true }).click();
      const desk = page.getByRole('dialog', { name: 'Project desk' });
      await desk.getByLabel('Session name').fill('Scala archive ' + period);
      await desk.getByRole('button', { name: 'Save project', exact: true }).click();
      await expect(desk.getByRole('button', { name: /Scala archive/ })).toBeVisible();
      await page.reload();
      await page.getByRole('button', { name: 'Studio', exact: true }).click();
      await rack.getByRole('button', { name: 'Arrange', exact: true }).click();
      const output = page.locator('.studio-exports');
      await output.locator('summary').click();
      await output.getByLabel('File to export').selectOption('track');
      await output.getByLabel('Effects tail').selectOption('0');
      check(
        await readRecording(page, output.getByRole('button', { name: 'Render WAV', exact: true })),
      );
      await page.getByRole('button', { name: 'Sound design', exact: true }).click();
      await page.getByRole('button', { name: 'Tuning', exact: true }).click();
      await expect(panel.getByRole('heading', { name })).toBeVisible();
      await panel.getByRole('button', { name: 'Reset to 12-TET' }).click();
      await expect(panel.getByRole('heading', { name: '12-tone equal temperament' })).toBeVisible();
      await expect(panel.getByLabel('Reference MIDI note')).toHaveValue('69');
      await expect(panel.getByLabel('Reference frequency (Hz)')).toHaveValue('440');
      await page.getByRole('button', { name: /Browse presets/ }).click();
      await browser.getByRole('button', { name: 'My presets' }).click();
      await browser
        .locator('.cd-preset')
        .filter({ hasText: 'Scale patch ' + period })
        .click();
      await browser.getByRole('button', { name: 'Close dialog' }).click();
      await expect(panel.getByRole('heading', { name })).toBeVisible();
    },
  );

test('Scala keyboard map refines the physical key layout, silences gaps and preserves PCM pitch live and offline', async ({
  page,
}) => {
  const p = {
    ...FACTORY_PRESETS[0],
    osc1: 'sine' as const,
    osc2: 'sine' as const,
    mix: 0,
    sub: 0,
    noise: 0,
    tune1: 0,
    tune2: 0,
    detune: 0,
    attack: 0.002,
    sustain: 1,
    release: 0.008,
    drive: 0,
    reverb: 0,
    delay: 0,
    chorus: 0,
    cutoff: 15800,
    resonance: 0.7,
    filterAmount: 0,
    lfoDepth: 0,
  };
  const bytes = '4\n48\n79\n48\n50\n300.0\n12\n0\nx\n7\n7\n';
  const tuning = readKeyboardMap(
    new TextEncoder().encode(bytes).buffer,
    'Open fifths.kbm',
    equalTemperament(),
  );
  const studio = emptyStudio(),
    scene = studio.scenes[0],
    track = newTrack('synth', 'Retuned lead', { ...p, tuning }),
    phrase = emptyPhrase();
  phrase.bars = 1;
  const notes = [48, 49, 50, 51, 52];
  phrase.layers = [
    {
      id: 'map',
      events: notes.flatMap((note, i) => [
        {
          beat: i * 0.5,
          event: { type: 'noteOn' as const, id: String(i), source: 'map', note, velocity: 0.85 },
        },
        {
          beat: i * 0.5 + 0.31,
          event: { type: 'noteOff' as const, id: String(i), source: 'map', note },
        },
      ]),
    },
  ];
  track.clips[scene.id] = { kind: 'synth', phrase };
  studio.tracks = [track];
  studio.arrangement = [{ id: 'one', sceneId: scene.id, repeats: 1 }];
  studio.conductor = { tempo: [{ beat: 0, bpm: 120 }], meter: [], endBeat: 2.5 };
  const session = makeProject(
    'Keyboard map',
    p,
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.addInitScript((s) => {
    localStorage.setItem('chromaforge.last-session', 'kbm');
    localStorage.setItem(
      'chromaforge.session.v1.kbm',
      JSON.stringify({ time: Date.now(), project: s }),
    );
  }, session);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Sound design', exact: true }).click();
  await page.getByRole('button', { name: 'Tuning', exact: true }).click();
  const group = page.getByRole('group', { name: 'Keyboard tuning' });
  await group
    .getByLabel('Scala keyboard map file')
    .setInputFiles({ name: 'Open fifths.kbm', mimeType: 'text/plain', buffer: Buffer.from(bytes) });
  await expect(group.getByRole('status')).toHaveText('Loaded Open fifths keyboard map.');
  await group.getByText('Inspect a mapped key', { exact: true }).click();
  await group.getByLabel('Inspect MIDI note').fill('49');
  await expect(group.getByLabel('Mapped pitch')).toHaveText('Unmapped · silent');
  await group.getByLabel('Inspect MIDI note').fill('50');
  await expect(group.getByLabel('Mapped pitch')).toHaveText('300 Hz');
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  for (const k of ['a', 'w', 's', 'e', 'd']) {
    await page.keyboard.down(k);
    await page.waitForTimeout(180);
    await page.keyboard.up(k);
    await page.waitForTimeout(100);
  }
  const live = await readRecording(
    page,
    page.getByRole('button', { name: 'Finish WAV', exact: true }),
  );
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const region = page.getByRole('region', { name: 'Multitrack studio' });
  await region.getByRole('button', { name: 'Arrange', exact: true }).click();
  const exports = page.locator('.studio-exports');
  await exports.locator('summary').click();
  await exports.getByLabel('File to export').selectOption('track');
  await exports.getByLabel('Effects tail').selectOption('0');
  const offline = await readRecording(
    page,
    exports.getByRole('button', { name: 'Render WAV', exact: true }),
  );
  const expected = [300 * 2 ** (-7 / 12), 300, 300, 300 * 2 ** (5 / 12)];
  for (const tones of [live, offline]) {
    expect(tones).toHaveLength(4);
    tones.forEach((hz, i) => expect(Math.abs(hz - expected[i])).toBeLessThan(1));
  }
});
