import { expect, test, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import {
  makeProject,
  serializeProject,
  FACTORY_PRESETS,
  defaultControllerSettings,
} from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { emptyStudio, newTrack } from '../src/studio/model';
import { dismissWavReceipt } from './wav-receipt';

// The low tone is common to both channels. The high tone has opposite phase.
function stereoFixture() {
  const hz = 22050,
    frames = hz,
    data = Buffer.alloc(44 + 4 * frames);
  data.write('RIFF');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(hz, 24);
  data.writeUInt32LE(hz * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++) {
    const low = 4000 * Math.sin((2 * Math.PI * 80 * i) / hz),
      side = 4000 * Math.sin((2 * Math.PI * 7000 * i) / hz);
    data.writeInt16LE(Math.round(low + side), 44 + 4 * i);
    data.writeInt16LE(Math.round(low - side), 46 + 4 * i);
  }
  const s = emptyStudio(),
    a = s.scenes[0];
  a.bars = 1;
  s.assets = [
    { id: 'stereo', name: 'Calibration.wav', mime: 'audio/wav', data: data.toString('base64') },
  ];
  const t = newTrack('sample', 'Test signal', FACTORY_PRESETS[0]);
  t.clips[a.id] = { kind: 'sample', assetId: 'stereo' };
  s.tracks = [t];
  s.arrangement = [{ id: 'a', sceneId: a.id, repeats: 1 }];
  return makeProject(
    'Channel devices',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    defaultControllerSettings(),
    s,
  );
}
async function render(page: Page) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Render WAV', exact: true }).click(),
  ]);
  await dismissWavReceipt(page, file.suggestedFilename());
  const data = await readFile((await file.path())!);
  return stereoEnergy(data, false);
}

function stereoEnergy(data: Buffer, findOnset: boolean) {
  const fmt = data.readUInt16LE(20),
    bits = data.readUInt16LE(34),
    rate = data.readUInt32LE(24);
  const bytes = bits / 8,
    start = data.indexOf('data', 36) + 8;
  expect(data.readUInt16LE(22)).toBe(2);
  expect(start).toBeGreaterThanOrEqual(44);
  const value = (i: number, c: number) =>
    fmt === 3
      ? data.readFloatLE(start + (2 * i + c) * bytes)
      : data.readIntLE(start + (2 * i + c) * bytes, bytes) / 2 ** (bits - 1);
  const frames = (data.length - start) / (2 * bytes);
  let onset = 0;
  if (findOnset) {
    while (onset < frames && Math.max(Math.abs(value(onset, 0)), Math.abs(value(onset, 1))) < 0.002)
      onset++;
    expect(onset + 0.8 * rate).toBeLessThan(frames);
  }
  let mid = 0,
    side = 0;
  for (let i = onset + Math.floor(rate * 0.35); i < onset + Math.floor(rate * 0.8); i++) {
    const l = value(i, 0),
      r = value(i, 1);
    mid += (l + r) ** 2;
    side += (l - r) ** 2;
  }
  return { rate, mid: Math.sqrt(mid), side: Math.sqrt(side) };
}

test('channel EQ, width, dynamics and bypass change the rendered stereo signal', async ({
  page,
}) => {
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'devices');
    localStorage.setItem(
      'chromaforge.session.v1.devices',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, stereoFixture());
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Mixer', exact: true }).click();
  await page.getByLabel('Channel devices for Test signal').click();
  await page.locator('.studio-exports summary').click();
  await page.getByLabel('Effects tail').selectOption('0');
  const dry = await render(page);
  const width = page.getByRole('slider', { name: 'Stereo width on Test signal' });
  await width.focus();
  await page.keyboard.press('Home');
  const mono = await render(page);
  expect(mono.side).toBeLessThan(dry.side * 0.01);
  expect(mono.mid / dry.mid).toBeCloseTo(1, 1);
  const lows = page.getByRole('slider', { name: 'Low shelf · 160 Hz on Test signal' });
  await lows.focus();
  await page.keyboard.press('Home');
  const cut = await render(page);
  expect(cut.mid).toBeLessThan(mono.mid * 0.28);
  await page.getByRole('button', { name: 'Bypass channel devices on Test signal' }).click();
  const bypass = await render(page);
  expect(bypass.mid / dry.mid).toBeCloseTo(1, 2);
  expect(bypass.side / dry.side).toBeCloseTo(1, 2);
  await page.getByRole('button', { name: 'Reset devices', exact: true }).click();
  await page.getByLabel('Compressor on Test signal').check();
  const threshold = page.getByRole('slider', { name: 'Threshold on Test signal' });
  await threshold.focus();
  await page.keyboard.press('Home');
  const compressed = await render(page);
  expect(compressed.mid).toBeGreaterThan(0);
  // The Web Audio compressor includes intrinsic gain compensation. Compare its
  // net attenuation to bypass, then check the independent makeup gain in dB.
  expect(compressed.mid).toBeLessThan(dry.mid * 0.65);
  await page.getByRole('slider', { name: 'Makeup gain on Test signal' }).focus();
  for (let n = 0; n < 12; n++) await page.keyboard.press('ArrowRight');
  const lifted = await render(page);
  expect(lifted.mid / compressed.mid).toBeCloseTo(10 ** (6 / 20), 1);
});

test('editable parametric bands shape real stereo playback, mixer and isolated WAVs once before and after freeze', async ({
  page,
}) => {
  test.setTimeout(100000);
  // Exercise a common 48 kHz device clock even on runners that default to
  // 44.1 kHz. The Studio freeze and master remain at their actual export rate.
  await page.addInitScript(() => {
    const measurement = Object.assign(window, { eqCapturedFrames: 0 });
    window.AudioWorkletNode = new Proxy(window.AudioWorkletNode, {
      construct(target, args) {
        const node = Reflect.construct(target, args) as AudioWorkletNode;
        if (args[1] === 'chromaforge-capture') {
          node.port.addEventListener('message', ({data}) => {
            if (data.type !== 'pcm') return;
            // Observe the actual recorder's default 16-bit stereo PCM. Ignore any
            // silence while the device-rate freeze is being prepared.
            const pcm = new Int16Array(data.data);
            const first = measurement.eqCapturedFrames > 0 ? 0 : pcm.findIndex(v => Math.abs(v) > 66);
            if (first >= 0) measurement.eqCapturedFrames += pcm.length / 2 - Math.floor(first / 2);
          });
        }
        return node;
      },
    });
    window.AudioContext = new Proxy(window.AudioContext, {
      construct(target, args) {
        return Reflect.construct(target, [{ ...args[0], sampleRate: 48000 }]);
      },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page
    .getByLabel('Import project JSON')
    .setInputFiles({
      name: 'Stereo.chromaforge.json',
      mimeType: 'application/json',
      buffer: Buffer.from(serializeProject(stereoFixture())),
    });
  await expect(page.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Mixer', exact: true }).click();
  await page.getByLabel('Channel devices for Test signal').click();
  await page.getByLabel('Parametric EQ on Test signal').click();
  const eq = page.getByRole('region', { name: 'Parametric equalizer for Test signal' });
  const box = page.locator('.studio-exports');
  await box.locator('summary').click();
  await box.getByLabel('Effects tail').selectOption('0');
  const dry = await render(page);
  const setBand = async (freq: number, db: number) => {
    await eq.getByRole('button', { name: 'Add EQ band' }).click();
    for (const [field, v] of [
      ['Frequency value', freq],
      ['Gain value', db],
    ] as const) {
      const n = eq.getByRole('spinbutton', { name: field });
      await n.fill(String(v));
      await n.press('Enter');
      await expect(n).toHaveValue(String(v));
    }
  };
  await setBand(80, 9);
  await setBand(7000, -8);
  await expect(eq.getByRole('img', { name: /Equalizer response/ })).toBeVisible();
  const wet = await render(page);
  expect(wet.mid / dry.mid).toBeCloseTo(10 ** (9 / 20), 1);
  expect(wet.side / dry.side).toBeCloseTo(10 ** (-8 / 20), 1);
  await eq.getByLabel('Bypass band').check();
  const bypass = await render(page);
  expect(bypass.side / dry.side).toBeCloseTo(1, 1);
  await eq.getByLabel('Bypass band').uncheck();
  await box.getByLabel('File to export').selectOption('track');
  const stem = await render(page);
  expect(stem.mid / stem.side).toBeCloseTo(wet.mid / wet.side, 1);
  await box.getByLabel('File to export').selectOption('master');
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const freeze = page.locator('.track-freeze');
  await freeze.locator('summary').click();
  await freeze.getByRole('button', { name: 'Freeze track', exact: true }).click();
  await expect(freeze.getByRole('button', { name: 'Unfreeze track', exact: true })).toBeEnabled({
    timeout: 30000,
  });
  const frozen = await render(page);
  expect(frozen.mid / wet.mid).toBeCloseTo(1, 2);
  expect(frozen.side / wet.side).toBeCloseTo(1, 2);
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await page.getByRole('button', { name: 'Play arrangement', exact: true }).click();
  // A short song can finish between UI observations. Keep the take running
  // until it actually contains a full second after the first sounding frame.
  await page.waitForFunction(
    () => (window as Window & { eqCapturedFrames: number }).eqCapturedFrames >= 48000,
    undefined,
    { timeout: 30000 },
  );
  const [live] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Finish WAV', exact: true }).click(),
  ]);
  const liveBytes = await readFile((await live.path())!);
  const heard = stereoEnergy(liveBytes, true);
  const ratio = heard.mid / heard.side / (wet.mid / wet.side);
  const evidence = { dry, wet, stem, frozen, heard, ratio };
  await writeFile(test.info().outputPath('eq-cross-rate.json'), JSON.stringify(evidence, null, 2));
  expect(frozen.rate).toBe(44100);
  expect(heard.rate).toBe(48000);
  expect(ratio).toBeCloseTo(1, 2);
});
