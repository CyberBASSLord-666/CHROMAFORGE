import { expect, test, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { dismissWavReceipt, expectSavedExports } from './wav-receipt';

const rate = 44100;
const frames = 2 * rate;
const fullScale = 8388608;

function source24(value: (frame: number, ch: number) => number) {
  const wav = Buffer.alloc(44 + frames * 6);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 6, 28);
  wav.writeUInt16LE(6, 32);
  wav.writeUInt16LE(24, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(frames * 6, 40);
  for (let i = 0; i < frames; i++)
    for (let ch = 0; ch < 2; ch++) wav.writeIntLE(value(i, ch), 44 + 6 * i + 3 * ch, 3);
  return wav;
}

async function open(page: Page) {
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await page.getByText('Session & track settings', { exact: true }).click();
  await page.getByLabel('Session length in beats').fill('4');
  await page.getByRole('button', { name: 'Set length', exact: true }).click();
}
async function take(page: Page, bytes: Buffer, name: string) {
  const rec = page.getByRole('region', { name: 'Timeline take recorder' });
  await rec
    .getByLabel('Import timeline audio file')
    .setInputFiles({ name, mimeType: 'audio/wav', buffer: bytes });
  await expect(rec.getByRole('status')).toContainText('added at beat 0.00');
  await expect(rec.getByRole('button', { name: 'Import audio', exact: true })).toBeVisible();
}
async function download(page: Page, bits: 'pcm16' | 'pcm24' | 'float32') {
  const controls = page.getByRole('region', { name: 'Timeline export' });
  await controls.getByLabel('Timeline mix WAV precision').selectOption(bits);
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    controls.getByRole('button', { name: 'Export timeline WAV' }).click(),
  ]);
  await dismissWavReceipt(page, file.suggestedFilename());
  const bytes = await readFile((await file.path())!);
  expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8);
  expect(bytes.readUInt32LE(24)).toBe(rate);
  expect(bytes.readUInt16LE(20)).toBe(bits === 'float32' ? 3 : 1);
  const width = bits === 'float32' ? 4 : bits === 'pcm24' ? 3 : 2;
  expect(bytes.readUInt16LE(34)).toBe(width * 8);
  expect(bytes.readUInt16LE(32)).toBe(width * 2);
  expect(bytes.readUInt32LE(28)).toBe(rate * width * 2);
  const offset = bits === 'float32' ? 58 : 44;
  expect(bytes.length - offset).toBe(frames * width * 2);
  if (bits === 'float32') expect(bytes.readUInt32LE(46)).toBe(frames);
  return { bytes, data: bytes.subarray(offset) };
}

test('Timeline downloads 24-bit low codes and floating master/stem headroom with defined PCM peak protection', async ({
  page,
}, info) => {
  const codes = [0, -1, 1, -257, 521, 4781901, -7425319, 8388607, -8388608];
  const sample = (i: number, ch: number) =>
    i < 512 || i >= frames - 512 ? 0 : codes[(i + ch * 3) % codes.length];
  await open(page);
  const source = source24(sample);
  await take(page, source, '24-bit precision probe.wav');
  const controls = page.getByRole('region', { name: 'Timeline export' });
  await expect(controls.getByLabel('Timeline mix WAV precision')).toHaveValue('pcm16');
  const p24 = await download(page, 'pcm24');
  const p16 = await download(page, 'pcm16');
  const limit = (x: number) =>
    Math.abs(x) <= 0.9 ? x : Math.sign(x) * (0.9 + 0.098 * Math.tanh((Math.abs(x) - 0.9) / 0.098));
  let mismatch16 = 0,
    mismatch24 = 0,
    mismatchFloat = 0;
  for (let i = 0; i < frames; i++)
    for (let ch = 0; ch < 2; ch++) {
      const v = limit(sample(i, ch) / fullScale);
      if (p24.data.readIntLE(6 * i + 3 * ch, 3) !== Math.round(v * fullScale)) mismatch24++;
      if (p16.data.readInt16LE(4 * i + 2 * ch) !== Math.round(v * 32768)) mismatch16++;
    }
  expect({ mismatch16, mismatch24 }).toEqual({ mismatch16: 0, mismatch24: 0 });
  await page.getByLabel('Track gain', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'Apply track settings', exact: true }).click();
  const floating = await download(page, 'float32');
  for (let i = 0; i < frames; i++)
    for (let ch = 0; ch < 2; ch++)
      if (floating.data.readFloatLE(i * 8 + ch * 4) !== (2 * sample(i, ch)) / fullScale)
        mismatchFloat++;
  expect(mismatchFloat).toBe(0);
  await Promise.all(
    [
      ['source', source],
      ['pcm16', p16.bytes],
      ['pcm24', p24.bytes],
      ['float32', floating.bytes],
    ].map(([name, bytes]) => writeFile(info.outputPath(name + '.wav'), bytes as Buffer)),
  );
  await controls.getByLabel('Timeline export format').selectOption('track');
  await expect(controls.getByLabel('Timeline mix WAV precision')).toHaveCount(0);
  const [stem] = await Promise.all([
    page.waitForEvent('download'),
    controls.getByRole('button', { name: 'Export timeline WAV' }).click(),
  ]);
  await dismissWavReceipt(page, stem.suggestedFilename());
  expect((await readFile((await stem.path())!)).equals(floating.bytes)).toBe(true);
  await expectSavedExports(page, 'Timeline export', 4);
});

test('one-point floating Timeline mix cancels eight noise/sine 24-bit inverse pairs in blocked order', async ({
  page,
}, info) => {
  test.setTimeout(90000);
  await open(page);
  let seed = 123456789;
  const noise = Int32Array.from({ length: frames }, () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return (seed >>> 9) - 4194304;
  });
  const tone = (i: number) => Math.round(7052345 * Math.sin((2 * Math.PI * 769 * i) / rate));
  const plus = source24((i, ch) => (ch ? tone(i) : noise[i]));
  const minus = source24((i, ch) => -(ch ? tone(i) : noise[i]));
  for (let lane = 0; lane < 16; lane++) {
    if (lane) await page.getByRole('button', { name: 'Add audio track', exact: true }).click();
    await take(page, lane < 8 ? plus : minus, lane < 8 ? 'positive.wav' : 'inverse.wav');
    if (lane === 7) {
      const { data } = await download(page, 'float32');
      expect(data.readFloatLE(1000 * 8)).toBe((8 * noise[1000]) / fullScale);
      expect(data.readFloatLE(1000 * 8 + 4)).toBe((8 * tone(1000)) / fullScale);
    }
  }
  const { bytes, data } = await download(page, 'float32');
  let nonzero = 0;
  for (let offset = 0; offset < data.length; offset += 4)
    if (data.readFloatLE(offset) !== 0) nonzero++;
  expect(nonzero).toBe(0);
  await writeFile(info.outputPath('eight-inverse-pairs.wav'), bytes);
});

test('per-track balance is applied to the downloaded mix, undo restores stereo fold and redo restores balance', async ({
  page,
}) => {
  await open(page);
  // Identical PCM channels distinguish stereo crossfeed (+6.02 dB) from balance (+3.01 dB).
  await take(
    page,
    source24(() => fullScale / 4),
    'Dual mono.wav',
  );
  const law = page.getByLabel('Track pan law');
  await expect(law).toHaveValue('stereo-pan');
  await page.getByLabel('Track pan', { exact: true }).fill('-1');
  await page.getByRole('button', { name: 'Apply track settings', exact: true }).click();
  const read = async () => {
    const { data } = await download(page, 'float32');
    return [data.readFloatLE(8000), data.readFloatLE(8004)];
  };
  expect(await read()).toEqual([0.5, 0]);
  await law.selectOption('constant-power-balance');
  await page.getByRole('button', { name: 'Apply track settings', exact: true }).click();
  const endpoint = [Math.fround(0.25 * Math.SQRT2), 0];
  expect(await read()).toEqual(endpoint);
  await page.getByRole('button', { name: 'Undo timeline edit', exact: true }).click();
  await expect(law).toHaveValue('stereo-pan');
  expect(await read()).toEqual([0.5, 0]);
  await page.getByRole('button', { name: 'Redo timeline edit', exact: true }).click();
  await expect(law).toHaveValue('constant-power-balance');
  expect(await read()).toEqual(endpoint);
});
