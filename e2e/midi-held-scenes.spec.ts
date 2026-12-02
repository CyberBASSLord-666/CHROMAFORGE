import { test, expect, type Browser } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { Track, finishMidi } from '../src/loop/smf';
import { previewMidiSong, buildStudioSong } from '../src/composer/songImport';
import { makeProject } from '../src/model/project';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';

function project(linked: boolean) {
  const file = new Track();
  file.event(29 * 480, [144, 60, 110]);
  file.event(31 * 480, [176, 64, 127]);
  file.event(31.5 * 480, [128, 60, 0]);
  file.event(34 * 480, [176, 64, 0]);
  const master = finishMidi([file.finish(35 * 480)], 480),
    preview = previewMidiSong(master),
    { studio } = buildStudioSong(preview, preview.parts, 240);
  studio.conductor = {
    tempo: [{ beat: 0, bpm: 240 }],
    meter: [{ beat: 0, numerator: 4, denominator: 4 }],
    endBeat: 35,
    sourcePpq: 480,
  };
  const track = studio.tracks[0];
  Object.assign(track.patch, {
    mode: 'poly',
    osc1: 'sine',
    osc2: 'sine',
    tune1: 0,
    tune2: 0,
    mix: 0,
    sub: 0,
    noise: 0,
    detune: 0,
    attack: 0.7,
    decay: 0.05,
    sustain: 1,
    release: 0.08,
    filterAmount: 0,
    cutoff: 15000,
    drive: 0,
    delay: 0,
    reverb: 0,
    chorus: 0,
    lfoDepth: 0,
    volume: 0.75,
  });
  if (!linked) {
    const clip = track.clips[studio.scenes[1].id];
    if (clip.kind === 'synth') delete clip.continuity;
  }
  return makeProject(
    'Held pad',
    track.patch,
    { ...emptyPhrase(), bpm: 240 },
    defaultMidiSettings(),
    undefined,
    studio,
  );
}
async function render(browser: Browser, baseURL: string | undefined, linked: boolean) {
  const ctx = await browser.newContext({ baseURL });
  try {
    const page = await ctx.newPage();
    await page.goto('/?workspace=legacy');
    await page.getByRole('button', { name: 'Project', exact: true }).click();
    const desk = page.getByRole('dialog', { name: 'Project desk' });
    await desk
      .getByLabel('Import project JSON')
      .setInputFiles({
        name: 'pad.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(project(linked))),
      });
    await expect(desk).toHaveCount(0);
    await page.getByRole('button', { name: 'Studio', exact: true }).click();
    const panel = page.locator('.studio-exports');
    await panel.locator('summary').click();
    await panel.getByLabel('Effects tail').selectOption('0');
    const [wav] = await Promise.all([
      page.waitForEvent('download'),
      panel.getByRole('button', { name: 'Render WAV', exact: true }).click(),
    ]);
    return await readFile((await wav.path())!);
  } finally {
    await ctx.close();
  }
}
function rms(data: Buffer, start: number, stop: number) {
  const rate = data.readUInt32LE(24);
  expect(data.readUInt16LE(20)).toBe(1);
  expect(data.readUInt16LE(22)).toBe(2);
  let sum = 0,
    n = 0;
  for (let f = Math.round(start * rate); f < Math.round(stop * rate); f++) {
    const i = 44 + f * 4;
    sum += (data.readInt16LE(i) ** 2 + data.readInt16LE(i + 2) ** 2) / 2;
    n++;
  }
  return Math.sqrt(sum / n) / 32768;
}
test('offline master preserves an actual pedal-latched envelope through a scene seam while an independent clip rearticulates', async ({
  browser,
  baseURL,
}) => {
  const joined = await render(browser, baseURL, true),
    separate = await render(browser, baseURL, false);
  const before = rms(joined, 7.92, 7.99),
    after = rms(joined, 8.01, 8.055),
    restart = rms(separate, 8.01, 8.055);
  expect(before).toBeGreaterThan(0.01);
  expect(after).toBeGreaterThan(before * 0.8);
  expect(after).toBeGreaterThan(restart * 2);
  expect(rms(joined, 8.68, 8.74)).toBeLessThan(after * 0.1);
});
