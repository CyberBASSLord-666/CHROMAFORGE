import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyPhrase, type TimedEvent } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyStudio, newTrack } from '../src/studio/model';
import { readFile as readMidi } from '../tests/read-midi';
import { dismissWavReceipt } from './wav-receipt';

function session() {
  const patch = {
    ...FACTORY_PRESETS[0],
    osc1: 'sine' as const,
    osc2: 'sine' as const,
    mix: 0,
    sub: 0,
    noise: 0,
    tune1: 0,
    tune2: 0,
    attack: 0.002,
    decay: 0.02,
    sustain: 1,
    release: 0.008,
    cutoff: 15000,
    resonance: 0.707,
    filterAmount: 0,
    lfoDepth: 0,
    detune: 0,
    velocitySensitivity: 0.8,
    drive: 0,
    chorus: 0,
    delay: 0,
    reverb: 0,
  };
  const phrase = emptyPhrase();
  phrase.bars = 1;
  const events: TimedEvent[] = [];
  for (let i = 0; i < 8; i++) {
    const key = { source: 'seeded', id: 'hit' + i, note: 60 + i };
    events.push(
      {
        beat: i / 2,
        event: { ...key, type: 'noteOn', velocity: 70 / 127 },
        variation: { chance: i === 0 ? 100 : i === 7 ? 0 : 55, velocity: 20 },
      },
      { beat: i / 2 + 0.12, event: { ...key, type: 'noteOff' } },
    );
  }
  phrase.layers = [{ id: 'probability', events, variation: { seed: 4090, pass: 7, evolve: true } }];
  const studio = emptyStudio(),
    scene = studio.scenes[0];
  scene.bars = 1;
  const track = newTrack('synth', 'Chance proof', patch);
  track.clips[scene.id] = { kind: 'synth', phrase };
  studio.tracks = [track];
  studio.arrangement = [{ id: 'verify', sceneId: scene.id, repeats: 2 }];
  return makeProject('Probability proof', patch, phrase, defaultMidiSettings(), undefined, studio);
}
async function setup(page: Page) {
  const p = session();
  await page.addInitScript((project) => {
    if (sessionStorage.getItem('chanceSeeded')) return;
    localStorage.setItem('chromaforge.last-session', 'chance');
    localStorage.setItem(
      'chromaforge.session.v1.chance',
      JSON.stringify({ time: Date.now(), project }),
    );
    sessionStorage.setItem('chanceSeeded', '1');
  }, p);
}
async function bytes(page: Page, button: Locator, wav = false) {
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  if (wav) await dismissWavReceipt(page, download.suggestedFilename());
  return readFile((await download.path())!);
}
function onsets(raw: Buffer) {
  const float = raw.readUInt16LE(20) === 3,
    rate = raw.readUInt32LE(24),
    size = float ? 8 : 4,
    offset = raw.indexOf('data') + 8;
  let last = -Infinity;
  const attacks: number[] = [];
  for (let at = offset; at + size <= raw.length; at += size) {
    const a = float ? raw.readFloatLE(at) : raw.readInt16LE(at) / 32768;
    if (Math.abs(a) < 0.003) continue;
    const t = (at - offset) / size / rate;
    if (t - last > 0.06) attacks.push(t);
    last = t;
  }
  return attacks;
}
type Scheduled = { context: 'live' | 'offline'; note: number; velocity: number };
declare global {
  interface Window {
    chanceProof: Scheduled[];
  }
}
test('a seeded evolving Studio sequence produces identical worklet attacks and velocities, MIDI notes, and measured WAV onsets live and offline', async ({
  page,
}) => {
  await setup(page);
  await page.addInitScript(() => {
    const ports = new WeakMap<MessagePort, 'live' | 'offline'>();
    window.chanceProof = [];
    const Original = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends Original {
      constructor(context: BaseAudioContext, name: string, options?: AudioWorkletNodeOptions) {
        super(context, name, options);
        if (name === 'chromaforge-instrument')
          ports.set(this.port, 'startRendering' in context ? 'offline' : 'live');
      }
    };
    const send = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (message, ...rest: unknown[]) {
      const e = message?.event,
        context = ports.get(this);
      if (context && e?.type === 'noteOn')
        window.chanceProof.push({ context, note: e.note, velocity: Math.round(e.velocity * 127) });
      return Reflect.apply(send, this, [message, ...rest]);
    };
  });
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await studio.getByRole('button', { name: 'Arrange', exact: true }).click();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await studio.getByRole('button', { name: 'Play arrangement', exact: true }).click();
  await expect(studio.getByText('Arrangement live', { exact: true })).toBeVisible();
  await expect(studio.locator('.studio-mode')).toHaveText('Stopped');
  const live = onsets(
    await bytes(page, page.getByRole('button', { name: 'Finish WAV', exact: true }), true),
  );
  const panel = page.locator('.studio-exports');
  await panel.locator('summary').click();
  await panel.getByLabel('File to export').selectOption('track');
  await panel.getByLabel('Effects tail').selectOption('0');
  const offline = onsets(
    await bytes(page, panel.getByRole('button', { name: 'Render WAV', exact: true }), true),
  );
  await panel.getByLabel('File to export').selectOption('midi');
  const midi = readMidi(
    await bytes(page, panel.getByRole('button', { name: 'Export arrangement MIDI' })),
  );
  const attacks = midi.tracks
    .flat()
    .filter((m) => m.status >> 4 === 9)
    .sort((a, b) => a.tick - b.tick);
  const predicted = attacks.map((a) => ({ note: a.bytes[0], velocity: a.bytes[1] }));
  expect(predicted.length).toBeGreaterThan(3);
  expect(predicted.length).toBeLessThan(15);
  const actual = await page.evaluate(() => window.chanceProof);
  for (const context of ['live', 'offline'] as const)
    expect(
      actual.filter((e) => e.context === context).map(({ note, velocity }) => ({ note, velocity })),
    ).toEqual(predicted);
  for (const signal of [live, offline]) {
    expect(signal).toHaveLength(attacks.length);
    attacks.forEach((a, i) =>
      expect(Math.abs(signal[i] - signal[0] - (a.tick / midi.ppq) * 0.5)).toBeLessThan(0.015),
    );
  }
});
test('piano roll applies chance, pass, reseed and undo, and v8 preserves editable originals on project restore', async ({
  page,
}) => {
  await setup(page);
  await page.goto('/?workspace=legacy');
  const editor = page.locator('.phrase-editor');
  await editor.locator(':scope > summary').click();
  const variation = editor.locator('.pe-variation');
  await variation.locator('summary').click();
  await variation.getByLabel('Play chance (%)').fill('0');
  await variation.getByLabel('Velocity variation (± MIDI)').fill('19');
  await variation.getByLabel('Variation seed').fill('4294967295');
  await variation.getByLabel('Variation pass').fill('42');
  await variation.getByLabel('Repeat behavior').selectOption('fixed');
  await variation.getByRole('button', { name: 'Apply note variation' }).click();
  await expect(variation.getByLabel('Resolved note variation')).toContainText(
    'Pass 42 · 0 of 1 attacks',
  );
  await variation.getByRole('button', { name: 'Next variation pass' }).click();
  await expect(variation.getByLabel('Variation pass')).toHaveValue('43');
  await variation.getByRole('button', { name: 'New variation seed' }).click();
  await expect(variation.getByLabel('Variation seed')).not.toHaveValue('4294967295');
  await editor.getByLabel('Undo phrase edit').click();
  await expect(variation.getByLabel('Variation seed')).toHaveValue('4294967295');
  await editor.getByLabel('Undo phrase edit').click();
  await expect(variation.getByLabel('Variation pass')).toHaveValue('42');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  let desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Session name').fill('Saved note chance');
  await desk.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(desk.getByRole('button', { name: /Saved note chance/ })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const data = JSON.parse(
    (await bytes(page, desk.getByRole('button', { name: 'Export JSON' }))).toString('utf8'),
  );
  expect(data.version).toBe(8);
  expect(data.phrase.layers[0].variation).toEqual({ seed: 4294967295, pass: 42, evolve: false });
  expect(data.phrase.layers[0].events[0].variation).toEqual({ chance: 0, velocity: 19 });
  expect(data.phrase.layers[0].events[0].event.velocity).toBeCloseTo(70 / 127, 6);
});
