import { test, expect, type Page, type Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack } from '../src/studio/model';
import { dismissWavReceipt } from './wav-receipt';

function inspect(bytes: Buffer) {
  const floating = bytes.readUInt16LE(20) === 3,
    rate = bytes.readUInt32LE(24),
    start = floating ? 58 : 44,
    stride = floating ? 8 : 4;
  const wave = Float32Array.from({ length: (bytes.length - start) / stride }, (_, i) =>
    floating
      ? bytes.readFloatLE(start + i * stride)
      : bytes.readInt16LE(start + i * stride) / 32768,
  );
  let last = -Infinity;
  const onsets: number[] = [];
  for (let i = 0; i < wave.length; i++) {
    if (Math.abs(wave[i]) < 0.002) continue;
    if (i - last > 0.045 * rate) onsets.push(i / rate);
    last = i;
  }
  function mag(hz: number) {
    const n = 2048;
    let peak = 0;
    for (let offset = 0; offset + n < wave.length; offset += n / 2) {
      let a = 0,
        b = 0;
      for (let i = 0; i < n; i++) {
        const x = wave[offset + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)),
          phase = (2 * Math.PI * i * hz) / rate;
        a += x * Math.cos(phase);
        b += x * Math.sin(phase);
      }
      peak = Math.max(peak, (4 * Math.hypot(a, b)) / n);
    }
    return peak;
  }
  return { onsets, mag, frames: wave.length, rate };
}
async function wav(page: Page, button: Locator) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  await dismissWavReceipt(page, file.suggestedFilename());
  return inspect(await readFile((await file.path())!));
}
test('FM designer, live conductor and offline stem produce measured sidebands and the same nonuniform note intervals', async ({
  page,
}) => {
  const patch = {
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
    decay: 0.02,
    sustain: 1,
    release: 0.005,
    cutoff: 12000,
    resonance: 0.71,
    lfoDepth: 0,
    filterAmount: 0,
    velocitySensitivity: 0,
    drive: 0,
    chorus: 0,
    delay: 0,
    reverb: 0,
    fmRatio: 1.5,
    fmIndex: 2,
    fmDecay: 0,
  };
  const s = emptyStudio(),
    sc = s.scenes[0];
  sc.bars = 1;
  const tr = newTrack('synth', 'FM probe', { ...patch, osc1: 'fm' }),
    phrase = emptyPhrase();
  phrase.bars = 1;
  const beats = [0, 0.2, 1.3, 2.6, 3.1];
  phrase.layers = [
    {
      id: 'p',
      events: beats.flatMap((beat, i) => [
        {
          beat,
          event: { type: 'noteOn' as const, id: 'n' + i, source: 'fm', note: 57, velocity: 1 },
        },
        {
          beat: beat + (i === 0 ? 0.022 : 0.18),
          event: { type: 'noteOff' as const, id: 'n' + i, source: 'fm', note: 57 },
        },
      ]),
    },
  ];
  tr.clips[sc.id] = { kind: 'synth', phrase };
  s.tracks = [tr];
  s.arrangement = [{ id: 'play', sceneId: sc.id, repeats: 1 }];
  s.conductor = {
    tempo: [
      { beat: 0, bpm: 180 },
      { beat: 1, bpm: 90 },
      { beat: 2.5, bpm: 240 },
    ],
    meter: [],
    endBeat: 3.5,
  };
  const session = makeProject(
    'FM clock',
    patch,
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    s,
  );
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'fm');
    localStorage.setItem(
      'chromaforge.session.v1.fm',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, session);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Sound design', exact: true }).click();
  await page
    .getByRole('group', { name: 'Oscillator A', exact: true })
    .getByLabel('Wave shape')
    .selectOption('fm');
  await expect(page.getByRole('button', { name: 'Porcelain bell', exact: true })).toBeVisible();
  const record = page.getByRole('button', { name: 'Record WAV', exact: true }),
    finish = page.getByRole('button', { name: 'Finish WAV', exact: true });
  await record.click();
  await page.keyboard.down('h');
  await expect(page.locator('footer').getByText('1 voice', { exact: true })).toBeVisible();
  await page.waitForTimeout(280);
  await page.keyboard.up('h');
  const keyboard = await wav(page, finish);
  expect(keyboard.mag(550)).toBeGreaterThan(0.008);
  expect(keyboard.mag(550)).toBeGreaterThan(3 * keyboard.mag(630));
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await studio.getByRole('button', { name: 'Arrange', exact: true }).click();
  await record.click();
  await studio.getByRole('button', { name: 'Play arrangement', exact: true }).click();
  await expect(studio.getByText('Arrangement live', { exact: true })).toBeVisible();
  await expect(studio.locator('.studio-mode')).toHaveText('Stopped');
  const live = await wav(page, finish);
  const rack = page.locator('.studio-exports');
  await rack.locator('summary').click();
  await rack.getByLabel('File to export').selectOption('track');
  await rack.getByLabel('Effects tail').selectOption('0');
  const stem = await wav(page, rack.getByRole('button', { name: 'Render WAV', exact: true }));
  const at = (b: number) =>
    b < 1 ? b / 3 : b < 2.5 ? 1 / 3 + ((b - 1) * 2) / 3 : 4 / 3 + (b - 2.5) / 4;
  expect(stem.frames).toBe(Math.ceil(at(3.5) * stem.rate));
  expect(Math.abs(stem.onsets[0] - 0.006)).toBeLessThan(0.0025);
  for (const output of [live, stem]) {
    expect(output.onsets).toHaveLength(beats.length);
    beats.forEach((b, i) =>
      expect(
        Math.abs(output.onsets[i] - output.onsets[0] - (at(b) - at(beats[0]))),
        JSON.stringify({
          path: output === live ? 'live' : 'offline',
          i,
          live: live.onsets,
          offline: stem.onsets,
        }),
      ).toBeLessThan(0.012),
    );
    expect(output.mag(550)).toBeGreaterThan(0.005);
    expect(output.mag(550)).toBeGreaterThan(3 * output.mag(630));
  }
});
