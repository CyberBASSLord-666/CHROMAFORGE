import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { defaultRouting, directRoute } from '../src/studio/routing';
import { encodeWav } from '../src/audio/wav';
import { dismissWavReceipt } from './wav-receipt';
async function fixture() {
  const studio = emptyStudio(),
    rate = 44100;
  studio.scenes[0].bars = 1;
  studio.routing = {
    ...defaultRouting,
    groups: [
      { id: 'keys', name: 'Pads', gain: 1, mute: false },
      { id: 'drums', name: 'Pulse', gain: 1, mute: false },
    ],
  };
  for (const [name, freq, gid] of [
    ['Tone', 600, 'keys'],
    ['Key', 125, 'drums'],
  ] as const) {
    const pcm = new Int16Array(2 * 2 * rate);
    for (let i = 0; i < 2 * rate; i++) {
      const t = i / rate;
      const sample = Math.round(
        (freq === 600 ? 0.15 : t > 0.52 && t < 0.91 ? 0.7 : 0) *
          32767 *
          Math.sin(2 * Math.PI * freq * t),
      );
      pcm[i * 2] = pcm[i * 2 + 1] = sample;
    }
    studio.assets.push({
      id: name,
      name,
      mime: 'audio/wav',
      data: Buffer.from(await encodeWav([pcm.buffer], rate).arrayBuffer()).toString('base64'),
    });
    const track = newTrack('sample', name, FACTORY_PRESETS[0]);
    track.gain = 1;
    track.route = { ...directRoute, group: gid };
    track.clips['scene-1'] = { kind: 'sample', assetId: name };
    studio.tracks.push(track);
  }
  studio.arrangement = [{ id: 'one', sceneId: 'scene-1', repeats: 1 }];
  return makeProject(
    'Keyed groups',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
}
async function getWav(page: Page) {
  const [d] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Render WAV', exact: true }).click(),
  ]);
  const wav = await readFile((await d.path())!);
  await dismissWavReceipt(page, d.suggestedFilename());
  expect(wav.readUInt16LE(20)).toBe(3);
  return (sec: number, f: number) => {
    let re = 0,
      im = 0;
    const rate = wav.readUInt32LE(24),
      n = rate * 0.08;
    for (let i = 0; i < n; i++) {
      const v = wav.readFloatLE(58 + (Math.round(sec * rate) + i) * 8);
      re += v * Math.cos((i * 2 * Math.PI * f) / rate);
      im += v * Math.sin((i * 2 * Math.PI * f) / rate);
    }
    return (2 * Math.hypot(re, im)) / n;
  };
}
test('group stem responds to a real isolated key without leaking its signal, recovers and retains the route', async ({
  page,
}) => {
  const p = await fixture();
  await page.addInitScript((project) => {
    localStorage.setItem('chromaforge.last-session', 'duck');
    localStorage.setItem(
      'chromaforge.session.v1.duck',
      JSON.stringify({ time: Date.now(), project }),
    );
  }, p);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Mixer', exact: true }).click();
  await page.locator('.studio-buses summary').first().click();
  await page.locator('.group-duck summary').first().click();
  await page.locator('.studio-exports summary').click();
  await page.getByLabel('File to export').selectOption('group');
  await page.getByLabel('Group to export').selectOption('keys');
  await page.getByLabel('Effects tail').selectOption('0');
  const unkeyed = await getWav(page);
  expect(unkeyed(0.7, 600)).toBeGreaterThan(0.1);
  await page.getByLabel('Sidechain source for Pads').selectOption('drums');
  const wet = await getWav(page);
  expect(wet(0.32, 600) / unkeyed(0.32, 600)).toBeCloseTo(1, 2);
  expect(wet(0.7, 600) / unkeyed(0.7, 600)).toBeLessThan(0.38);
  expect(wet(1.7, 600) / unkeyed(1.7, 600)).toBeGreaterThan(0.96);
  expect(wet(0.7, 125)).toBeLessThan(0.001);
  await page.getByLabel('File to export').selectOption('track');
  await page.getByLabel('Stem track').selectOption({ label: 'Tone' });
  const isolated = await getWav(page);
  expect(isolated(0.7, 600)).toBeCloseTo(wet(0.7, 600), 3);
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [d] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export JSON', exact: true }).click(),
  ]);
  const json = JSON.parse(await readFile((await d.path())!, 'utf8'));
  expect(json.version).toBe(8);
  expect(json.studio.routing.groups[0].duck.key).toBe('drums');
  console.info(
    'Group sidechain reduction dB:',
    20 * Math.log10(wet(0.7, 600) / unkeyed(0.7, 600)),
    'key leakage',
    wet(0.7, 125),
  );
});

test('live group key attenuates a sustained part in the recorded stereo master', async ({
  page,
}) => {
  const p = await fixture();
  p.studio.routing!.groups[0].duck = {
    key: 'drums',
    threshold: -24,
    ratio: 4,
    attack: 6,
    release: 140,
  };
  await page.addInitScript((project) => {
    localStorage.setItem('chromaforge.last-session', 'ld');
    localStorage.setItem(
      'chromaforge.session.v1.ld',
      JSON.stringify({ time: Date.now(), project }),
    );
  }, p);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await page.getByRole('button', { name: 'Play arrangement', exact: true }).click();
  await page.waitForTimeout(2300);
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Finish WAV', exact: true }).click(),
  ]);
  const bytes = await readFile((await file.path())!);
  const rate = bytes.readUInt32LE(24);
  let first = 0;
  while (first < (bytes.length - 44) / 4 && Math.abs(bytes.readInt16LE(44 + first * 4)) < 60)
    first++;
  const magnitude = (time: number, pitch: number) => {
    let x = 0,
      y = 0;
    const n = Math.round(rate * 0.08);
    for (let i = 0; i < n; i++) {
      const v = bytes.readInt16LE(44 + (first + Math.round(time * rate) + i) * 4) / 32768;
      x += v * Math.cos((2 * Math.PI * pitch * i) / rate);
      y += v * Math.sin((2 * Math.PI * pitch * i) / rate);
    }
    return (2 * Math.hypot(x, y)) / n;
  };
  const base = magnitude(0.32, 600);
  expect(base).toBeGreaterThan(0.05);
  expect(magnitude(0.7, 600)).toBeLessThan(base * 0.42);
  expect(magnitude(0.7, 125)).toBeGreaterThan(0.15);
  expect(magnitude(1.7, 600)).toBeGreaterThan(base * 0.94);
});
