import { test, expect, type Page, type Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { makeProject, FACTORY_PRESETS, type Patch } from '../src/model';
import { importCycleWav } from '../src/design/waveImport';
import { encodeWav } from '../src/audio/wav';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { dismissWavReceipt } from './wav-receipt';

async function recording(page: Page, button: Locator) {
  const [d] = await Promise.all([page.waitForEvent('download'), button.click()]);
  await dismissWavReceipt(page, d.suggestedFilename());
  const b = await readFile((await d.path())!);
  const floating = b.readUInt16LE(20) === 3,
    start = floating ? 58 : 44,
    step = floating ? 8 : 4,
    rate = b.readUInt32LE(24);
  const samples = Float32Array.from({ length: Math.floor((b.length - start) / step) }, (_, i) =>
    floating ? b.readFloatLE(start + i * step) : b.readInt16LE(start + i * step) / 32768,
  );
  function amplitude(hz: number, from = 0, to = samples.length / rate) {
    let max = 0;
    const n = Math.floor(0.075 * rate);
    for (
      let pos = Math.floor(from * rate);
      pos + n < Math.min(samples.length, to * rate);
      pos += Math.floor(n / 2)
    ) {
      let a = 0,
        b = 0;
      for (let i = 0; i < n; i++) {
        const v = samples[pos + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)),
          angle = (2 * Math.PI * i * hz) / rate;
        a += v * Math.cos(angle);
        b += v * Math.sin(angle);
      }
      max = Math.max(max, (4 * Math.hypot(a, b)) / n);
    }
    return max;
  }
  return amplitude;
}
test('imported WAV cycles play at keyboard pitch and the recorded wavetable scan reaches the offline stem', async ({
  page,
}) => {
  const pcm = new Int16Array(512 * 2 * 2);
  for (let i = 0; i < 1024; i++) {
    const ph = (2 * Math.PI * (i % 512)) / 512,
      y = 0.44 * Math.sin(ph) + (i < 512 ? 0 : 0.46 * Math.cos(3 * ph));
    pcm[2 * i] = pcm[2 * i + 1] = Math.round(y * 32767);
  }
  const wav = encodeWav([pcm.buffer], 48000),
    waveFrames = await importCycleWav(wav, 'Two colors.wav', 512);
  const p: Patch = {
    ...FACTORY_PRESETS[0],
    osc1: 'sine',
    osc2: 'sine',
    mix: 0,
    sub: 0,
    noise: 0,
    tune1: 0,
    tune2: 0,
    detune: 0,
    attack: 0.002,
    sustain: 1,
    release: 0.01,
    cutoff: 12000,
    resonance: 0.71,
    lfoDepth: 0,
    filterAmount: 0,
    velocitySensitivity: 0,
    drive: 0,
    chorus: 0,
    delay: 0,
    reverb: 0,
  };
  const studio = emptyStudio(),
    sc = studio.scenes[0],
    track = newTrack('synth', 'Wave probe', {
      ...p,
      osc1: 'wavetable',
      waveTable: 'custom',
      waveFrames,
      wavePosition: 0,
    }),
    phrase = emptyPhrase();
  phrase.bars = 1;
  phrase.layers = [
    {
      id: 'scan',
      events: [
        { beat: 0, event: { type: 'noteOn', id: '1', source: 'take', note: 57, velocity: 1 } },
        {
          beat: 1,
          event: { type: 'automation', target: 'wavePosition', source: 'take', value: 1 },
        },
        { beat: 2, event: { type: 'noteOff', id: '1', source: 'take', note: 57 } },
      ],
    },
  ];
  track.clips[sc.id] = { kind: 'synth', phrase };
  studio.tracks = [track];
  studio.arrangement = [{ id: 'play', sceneId: sc.id, repeats: 1 }];
  studio.conductor = { tempo: [{ beat: 0, bpm: 120 }], meter: [], endBeat: 2 };
  const session = makeProject(
    'Wave probe',
    p,
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.addInitScript((s) => {
    localStorage.setItem('chromaforge.last-session', 'wavetable');
    localStorage.setItem(
      'chromaforge.session.v1.wavetable',
      JSON.stringify({ time: Date.now(), project: s }),
    );
  }, session);
  await page.goto('./');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Sound design', exact: true }).click();
  await page
    .getByRole('group', { name: 'Oscillator A', exact: true })
    .getByLabel('Wave shape')
    .selectOption('wavetable');
  const group = page.getByRole('group', { name: 'Wavetable', exact: true });
  await group.getByText('Import a wavetable', { exact: true }).click();
  await group
    .getByLabel('Cycle WAV file')
    .setInputFiles({
      name: 'Two colors.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from(await wav.arrayBuffer()),
    });
  await expect(group.getByRole('status')).toContainText('Loaded 2 frames');
  await group.getByRole('slider', { name: 'Position', exact: true }).fill('1');
  const record = page.getByRole('button', { name: 'Record WAV', exact: true });
  await record.click();
  await page.keyboard.down('h');
  await expect(page.locator('footer').getByText('1 voice', { exact: true })).toBeVisible();
  await page.waitForTimeout(260);
  await page.keyboard.up('h');
  const played = await recording(
    page,
    page.getByRole('button', { name: 'Finish WAV', exact: true }),
  );
  expect(played(220)).toBeGreaterThan(0.012);
  expect(played(660)).toBeGreaterThan(0.012);
  expect(played(660)).toBeGreaterThan(8 * played(742));
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const region = page.getByRole('region', { name: 'Multitrack studio' });
  await region.getByRole('button', { name: 'Arrange', exact: true }).click();
  const exports = page.locator('.studio-exports');
  await exports.locator('summary').click();
  await exports.getByLabel('File to export').selectOption('track');
  await exports.getByLabel('Effects tail').selectOption('0');
  const stem = await recording(
    page,
    exports.getByRole('button', { name: 'Render WAV', exact: true }),
  );
  expect(stem(220, 0.04, 0.41)).toBeGreaterThan(0.025);
  expect(stem(660, 0.04, 0.41)).toBeLessThan(0.001);
  expect(stem(660, 0.67, 0.96)).toBeGreaterThan(0.021);
  expect(stem(220, 0.67, 0.96)).toBeGreaterThan(0.016);
});
