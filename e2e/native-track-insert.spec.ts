import { expect, test as base, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { emptyStudio, newTrack } from '../src/studio/model';
import { FACTORY_PRESETS, makeProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { dismissWavReceipt } from './wav-receipt';

import { startPrintFixture } from './native-print-server';

const test = base.extend<{ insertURL: string }>({
  insertURL: async ({ baseURL }, use) => {
    const real = process.env.CHROMAFORGE_NATIVE_INSERT_URL;
    if (real) {
      await use(real);
      return;
    }
    const key = 'local_fixture_insert_access_1';
    const fixture = await startPrintFixture(baseURL!, key, {
      plugin: {
        id: 'fixture-gain',
        name: 'Reference gain',
        kind: 'effect',
        parameters: [{ id: 'output_gain', name: 'Output gain', value: 0.5 }],
      },
      render(body) {
        const count = body.readUInt32BE(0);
        const config = JSON.parse(body.toString('utf8', 4, 4 + count));
        expect(config.operation).toBe('track-insert');
        expect(config.id).toBe('fixture-gain');
        const wav = Buffer.from(body.subarray(4 + count));
        const gain = Math.pow(10, (config.parameters.output_gain - 0.5) * 3);
        for (let i = 58; i < wav.length; i += 4) wav.writeFloatLE(wav.readFloatLE(i) * gain, i);
        return {
          wav,
          headers: {
            'X-Chromaforge-Plugin-Id': 'fixture-gain',
            'X-Chromaforge-Compensated-Frames': '31',
          },
        };
      },
    });
    try {
      await use(fixture.origin + '/?workspace=legacy#native=' + key);
    } finally {
      await fixture.close();
    }
  },
});

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
async function arrange(page: Page) {
  await button(page, 'Studio').click();
  await button(page, 'Arrange').click();
}
async function render(page: Page, range = false) {
  const box = page.locator('.studio-exports');
  if (!(await box.evaluate((n) => (n as HTMLDetailsElement).open)))
    await box.locator('summary').click();
  await box.getByLabel('Effects tail').selectOption('0');
  await box.getByLabel('WAV precision').selectOption('float32');
  await box.getByLabel('Render range').selectOption(range ? 'selection' : 'song');
  if (range) {
    await box.getByLabel('Render start beat').fill('1');
    await box.getByLabel('Render end beat').fill('2');
  }
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    box.getByRole('button', { name: 'Render WAV', exact: true }).click(),
  ]);
  const bytes = await readFile((await file.path())!);
  await dismissWavReceipt(page, file.suggestedFilename());
  return bytes;
}
function signal(bytes: Buffer) {
  const start = bytes.indexOf('data', 36) + 8;
  expect(bytes.readUInt16LE(20)).toBe(3);
  const energy = [0, 0];
  for (let i = start; i < bytes.length; i += 8)
    for (let c = 0; c < 2; c++) energy[c] += bytes.readFloatLE(i + c * 4) ** 2;
  return energy.map((v) => Math.sqrt(v / ((bytes.length - start) / 8)));
}
test('two arrangement tracks keep independent native prints, bypass, range and portable sound', async ({
  page,
  browser,
  insertURL,
}, info) => {
  test.setTimeout(150000);
  const studio = emptyStudio(),
    scene = studio.scenes[0];
  scene.bars = 1;
  const sound = { ...FACTORY_PRESETS[0], noise: 0, delay: 0, reverb: 0, chorus: 0, release: 0.08 };
  studio.tracks = [
    ['Low', 48, -1],
    ['High', 79, 1],
  ].map(([name, note, pan]) => {
    const t = newTrack('synth', String(name), sound);
    t.pan = Number(pan);
    t.gain = 0.15;
    const phrase = emptyPhrase();
    phrase.bars = 1;
    phrase.layers = [
      {
        id: 'part',
        events: [
          {
            beat: 0.25,
            event: { type: 'noteOn', id: 'n', note: Number(note), velocity: 0.8, source: 'pad' },
          },
          { beat: 3, event: { type: 'noteOff', id: 'n', note: Number(note), source: 'pad' } },
        ],
      },
    ];
    t.clips[scene.id] = { kind: 'synth', phrase };
    return t;
  });
  studio.arrangement = [{ id: 'bar', sceneId: scene.id, repeats: 1 }];
  const song = makeProject(
    'Native alignment',
    sound,
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    studio,
  );
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'native-alignment');
    localStorage.setItem(
      'chromaforge.session.v1.native-alignment',
      JSON.stringify({ time: 0, project: p }),
    );
  }, song);
  await page.goto(insertURL);
  await arrange(page);
  const dry = await render(page),
    before = signal(dry);
  const insert = page.locator('.track-native-insert');
  async function print(name: string, value: string) {
    const picker = page.getByLabel('Selected song region');
    const option = await picker
      .locator('option')
      .filter({ hasText: new RegExp('^' + name + ' ·') })
      .getAttribute('value');
    expect(option).toBeTruthy();
    await picker.selectOption(option!);
    if (!(await insert.evaluate((n) => (n as HTMLDetailsElement).open)))
      await insert.locator(':scope > summary').click();
    const control = insert.getByLabel('Effect parameter');
    await expect(control).toBeVisible();
    const id = await control
      .locator('option')
      .evaluateAll((opts) =>
        opts
          .find((o) => (o as HTMLOptionElement).value.startsWith('output_gain'))
          ?.getAttribute('value'),
      );
    expect(id).toBeTruthy();
    await control.selectOption(id!);
    await insert.getByLabel('Parameter position (%)').fill(value);
    await insert.getByRole('button', { name: 'Print native insert' }).click();
    await expect(insert.getByRole('button', { name: 'Bypass printed insert' })).toBeEnabled({
      timeout: 45000,
    });
  }
  await print('Low', '22');
  const soloPrint = signal(await render(page));
  expect(soloPrint[0]).toBeLessThan(before[0] * 0.65);
  expect(soloPrint[1] / before[1]).toBeCloseTo(1, 3);
  await insert.getByRole('button', { name: 'Bypass printed insert' }).click();
  const bypass = signal(await render(page));
  expect(bypass[0] / before[0]).toBeCloseTo(1, 3);
  await insert.getByRole('button', { name: 'Use printed insert' }).click();
  await print('High', '30');
  const both = await render(page),
    levels = signal(both);
  expect(levels[0] / soloPrint[0]).toBeCloseTo(1, 3);
  expect(levels[1]).toBeLessThan(before[1] * 0.85);
  const excerpt = await render(page, true);
  // A selection must read the active native print, including when its scoped
  // conductor ends earlier than the source that produced the cache key.
  const ratio = signal(excerpt)[0] / signal(excerpt)[1];
  expect(Number.isFinite(ratio)).toBe(true);
  const middle = both.subarray(58 + Math.round(0.5 * 44100) * 8, 58 + Math.round(1 * 44100) * 8);
  const rangeData = excerpt.subarray(58);
  expect(rangeData.equals(middle)).toBe(true);
  await button(page, 'Project').click();
  const [bundle] = await Promise.all([
    page.waitForEvent('download'),
    button(page, 'Export project bundle').click(),
  ]);
  const packed = await readFile((await bundle.path())!),
    entries = unzipSync(packed);
  const project = JSON.parse(Buffer.from(entries['project.json']).toString());
  const prints = project.studio.tracks.map(
    (t: { frozen: { asset: { id: string }; nativeInsert: { latencyFrames: number } } }) => t.frozen,
  );
  expect(prints[0].asset.id).not.toBe(prints[1].asset.id);
  for (const print of prints) {
    expect(print.nativeInsert.latencyFrames).toBeGreaterThan(0);
    expect(entries['audio/' + print.asset.id + '.wav']).toBeTruthy();
  }
  const fresh = await browser.newContext({
    baseURL: new URL(insertURL).origin,
  });
  try {
    const other = await fresh.newPage();
    await other.goto('/?workspace=legacy');
    await button(other, 'Project').click();
    await other.getByLabel('Import portable project bundle').setInputFiles({
      name: 'native-tracks.chromaforge',
      mimeType: 'application/octet-stream',
      buffer: packed,
    });
    await expect(other.getByRole('dialog', { name: 'Project desk' })).toBeHidden();
    await arrange(other);
    expect((await render(other)).equals(both)).toBe(true);
  } finally {
    await fresh.close();
  }
  await writeFile(info.outputPath('native-track-mix.wav'), both);
  await writeFile(info.outputPath('native-track-project.chromaforge'), packed);
  await writeFile(
    info.outputPath('native-track-results.json'),
    JSON.stringify(
      {
        mode: process.env.CHROMAFORGE_NATIVE_INSERT_URL
          ? 'desktop companion'
          : 'local HTTP processor',
        dry: before,
        oneTrack: soloPrint,
        twoTracks: levels,
        sourceBypass: bypass,
        latencyFrames: prints.map(
          (p: { nativeInsert: { latencyFrames: number } }) => p.nativeInsert.latencyFrames,
        ),
        rangeMatchesMaster: true,
        restoredMasterIdentical: true,
      },
      null,
      2,
    ),
  );
});
