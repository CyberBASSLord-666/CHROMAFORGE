import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { FACTORY_PRESETS, makeProject, parseProject } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';
import { demoStudio, emptyStudio, newTrack } from '../src/studio/model';
import { dismissWavReceipt } from './wav-receipt';
import { measureRackWav } from './live-rack-audio';
import { legacyURL } from './legacy-url.mjs';

const real = process.env.CHROMAFORGE_NATIVE_RACK_URL;
const title = real
  ? 'an installed two-channel VST3 rack shapes the recorded mix, aligns attacks and reopens saved assignments'
  : 'two live track assignments recover from an unavailable companion and survive a fresh project import';
const btn = (view: Page | Locator, name: string) => view.getByRole('button', { name, exact: true });
const fixtureToken = 'local_fixture_track_rack_access_1';
const names = ['Low reed', 'High reed'];
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function referenceScore() {
  const patch = {
    ...FACTORY_PRESETS[0],
    osc1: 'sine' as const,
    osc2: 'sine' as const,
    mix: 0,
    tune1: 0,
    detune: 0,
    filterAmount: 0,
    cutoff: 16000,
    sub: 0,
    noise: 0,
    chorus: 0,
    drive: 0,
    reverb: 0,
    delay: 0,
    attack: 0.003,
    release: 0.025,
    sustain: 1,
    lfoDepth: 0,
  };
  const studio = emptyStudio(),
    scene = studio.scenes[0];
  scene.bars = 1;
  studio.tracks = names.map((name, i) => {
    const t = newTrack('synth', name, patch);
    t.gain = 0.3;
    t.pan = i ? 1 : -1;
    const phrase = emptyPhrase(),
      note = { id: 'tone', source: 'keys', note: i ? 69 : 57 };
    phrase.bars = 1;
    phrase.bpm = 120;
    phrase.layers = [
      {
        id: 'pattern',
        events: [
          { beat: 0.5, event: { type: 'noteOn', ...note, velocity: 0.86 } },
          { beat: 3, event: { type: 'noteOff', ...note } },
        ],
      },
    ];
    t.clips[scene.id] = { kind: 'synth', phrase };
    return t;
  });
  studio.arrangement = [{ id: 'music', sceneId: scene.id, repeats: 1 }];
  return makeProject(
    'Live rack soundcheck',
    patch,
    { ...emptyPhrase(), bpm: 120 },
    defaultMidiSettings(),
    undefined,
    studio,
  );
}

async function installManifest(page: Page, failFirst: boolean) {
  await page.route(/\/native\/v1\/plugins?$/, async (r) => {
    expect(r.request().headers()['authorization']).toBe('Bearer ' + fixtureToken);
    if (failFirst) {
      failFirst = false;
      await r.fulfill({ status: 503, json: { error: 'The reference effect is offline.' } });
    } else {
      const plugin = {
          id: 'reference-level',
          name: 'Reference level',
          kind: 'effect',
          parameters: [{ id: 'output_gain', name: 'Output gain', value: 0.5 }],
        };
      await r.fulfill({ json: r.request().url().endsWith('/plugins') ? { version: 1, plugins: [plugin] } : plugin });
    }
  });
}

async function openWithScore(page: Page, url: string, json: Buffer) {
  await page.goto(legacyURL(url));
  expect(new URL(page.url()).hash).toBe('');
  await btn(page, 'Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  await desk.getByLabel('Import project JSON').setInputFiles({
    name: 'rack.chromaforge.json',
    mimeType: 'application/json',
    buffer: json,
  });
  await expect(desk).toBeHidden();
  await btn(page, 'Studio').click();
  await btn(page.getByRole('region', { name: 'Multitrack studio' }), 'Mixer').click();
  const rack = page.locator('details.native-track-rack');
  await rack.locator(':scope > summary').click();
  return rack;
}
async function chooseParameter(rack: Locator, channel: string, prefix = 'output_gain') {
  await rack
    .getByRole('combobox', { name: 'Effect channel', exact: true })
    .selectOption({ label: channel });
  const param = rack.getByRole('combobox', { name: 'Live parameter', exact: true });
  const id = await param
    .locator('option')
    .evaluateAll(
      (opts, prefix) =>
        opts.find((o) => (o as HTMLOptionElement).value.startsWith(prefix))?.getAttribute('value'),
      prefix,
    );
  expect(id, 'The effect exposes the ' + prefix + ' parameter').toBeTruthy();
  await param.selectOption(id!);
  return id!;
}
async function level(rack: Locator, value: number) {
  const field = rack.getByRole('spinbutton', { name: 'Live parameter percent', exact: true });
  await field.fill(String(value));
  await field.press('Enter');
  await expect(field).toHaveValue(String(value));
}
async function exportPanel(page: Page) {
  const panel = page.locator('details.studio-exports');
  if (!(await panel.evaluate((el: HTMLDetailsElement) => el.open))) await panel.locator('summary').click();
  return panel;
}
async function capture(page: Page, path: string, fromExport = false) {
  const recorder = fromExport ? await exportPanel(page) : page;
  await btn(recorder, fromExport ? 'Record live mix' : 'Record WAV').click();
  await expect(btn(page, 'Finish WAV')).toBeVisible();
  await btn(page, 'Play Studio arrangement').click();
  const mode = page.getByRole('region', { name: 'Multitrack studio' }).locator('.studio-mode');
  await expect(mode).toHaveText('Arrangement live');
  await expect(mode).toHaveText('Stopped', { timeout: 15000 });
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    btn(recorder, fromExport ? 'Finish live mix' : 'Finish WAV').click(),
  ]);
  await file.saveAs(path);
  const bytes = await readFile(path);
  const receipt = page.getByRole('dialog', { name: 'Your WAV recording' });
  const [downloadAgain] = await Promise.all([
    page.waitForEvent('download'),
    receipt.getByRole('link', { name: 'Download WAV', exact: true }).click(),
  ]);
  expect(hash(await readFile((await downloadAgain.path())!))).toBe(hash(bytes));
  await dismissWavReceipt(page, file.suggestedFilename());
  return { ...measureRackWav(bytes), sha256: hash(bytes) };
}

test(title, async ({ page, browser, baseURL }, info) => {
  const url = real || new URL('/#native=' + fixtureToken, baseURL).href;
  test.setTimeout(real ? 160000 : 45000);
  if (!real) await installManifest(page, true);
  const score = referenceScore(),
    rack = await openWithScore(page, url, Buffer.from(JSON.stringify(score)));
  if (!real) {
    await expect(rack).toContainText('The reference effect is offline.');
    await btn(rack, 'Retry effect connection').click();
  }
  for (const name of names) await rack.getByRole('checkbox', { name, exact: true }).check();
  const parameterId = await chooseParameter(rack, names[0]);
  await level(rack, 50);
  await chooseParameter(rack, names[1]);
  await level(rack, 55);
  const stop = btn(rack, 'Stop live track monitoring');
  async function start() {
    const ready = page.waitForResponse(
      (r) => r.url().endsWith('/native/v1/live/rack/start') && r.request().method() === 'POST',
    );
    await btn(rack, 'Start live track monitoring').click();
    const response = await ready;
    expect(response.status()).toBe(200);
    const config = await response.json();
    expect(config.channels.map((c: { trackId: string }) => c.trackId).sort()).toEqual(
      score.studio.tracks.map((t) => t.id).sort(),
    );
    expect(config.maxLatencyFrames).toBe(
      Math.max(...config.channels.map((c: { latencyFrames: number }) => c.latencyFrames)),
    );
    const delay = rack.getByText(/Aligned monitoring delay/);
    await expect(delay).toBeVisible({ timeout: 40000 });
    const match = (await delay.innerText()).match(/delay ([0-9,]+) frames/);
    expect(match).toBeTruthy();
    expect(Number(match![1].replaceAll(',', ''))).toBe(2048 * 6 + config.maxLatencyFrames);
    return config.channels.map((c: { trackId: string; latencyFrames: number }) => ({
      trackId: c.trackId,
      latencyFrames: c.latencyFrames,
    }));
  }
  async function stopMonitoring(panel: Locator) {
    const closed = page.waitForResponse(
      (r) => r.url().endsWith('/native/v1/live/rack/stop') && r.request().method() === 'POST',
    );
    await btn(panel, 'Stop live track monitoring').click();
    expect((await closed).status()).toBe(200);
    await expect(btn(panel, 'Start live track monitoring')).toBeEnabled();
  }
  let normal, quiet, channelLatency;
  if (real) {
    // CHOW reports a different native latency for each of these oversampling modes.
    // Both track outputs must still start together in the recorded performance.
    await chooseParameter(rack, names[0], 'oversampling');
    await level(rack, 0);
    await chooseParameter(rack, names[1], 'oversampling');
    await level(rack, 75);
    await rack
      .getByRole('combobox', { name: 'Monitoring buffer', exact: true })
      .selectOption('2048:6');
    channelLatency = await start();
    expect(
      new Set(channelLatency.map((c: { latencyFrames: number }) => c.latencyFrames)).size,
    ).toBe(2);
    normal = await capture(page, info.outputPath('rack-neutral.wav'), true);
    await expect(stop).toBeVisible();
  }
  await chooseParameter(rack, names[0]);
  await level(rack, 22);
  if (real) quiet = await capture(page, info.outputPath('rack-low-channel-reduced.wav'));
  const bypass = btn(rack, 'Bypass channel effect');
  await bypass.click();
  await expect(bypass).toHaveAttribute('aria-pressed', 'true');
  await chooseParameter(rack, names[1]);
  await expect(bypass).toHaveAttribute('aria-pressed', 'false');
  if (real && normal && quiet) {
    await level(rack, 30);
    const bypassed = await capture(page, info.outputPath('rack-low-bypassed-high-reduced.wav'));
    for (const probe of [normal, quiet, bypassed]) {
      expect(probe.rate).toBeGreaterThanOrEqual(44100);
      expect(probe.frames / probe.rate).toBeGreaterThan(1.5);
      expect(probe.onsetDifferenceMs).toBeLessThanOrEqual(20);
      for (const ch of probe.channels) {
        expect(ch.level).toBeGreaterThan(0.0001);
        expect(ch.fundamental).toBeGreaterThan(2 * ch.otherPitch);
      }
    }
    expect(quiet.channels[0].level / normal.channels[0].level).toBeLessThan(0.65);
    expect(bypassed.channels[0].level / quiet.channels[0].level).toBeGreaterThan(1.5);
    const unchangedHigh = quiet.channels[1].level / normal.channels[1].level;
    expect(unchangedHigh).toBeGreaterThan(0.75);
    expect(unchangedHigh).toBeLessThan(1.3);
    expect(bypassed.channels[1].level / quiet.channels[1].level).toBeLessThan(0.65);
    await level(rack, 55);
    await writeFile(
      info.outputPath('two-channel-measurements.json'),
      JSON.stringify(
        {
          source: 'Installed CHOW Tape Model, two persistent instances and real browser recorder',
          channelLatency,
          gainPercent: { normal: [50, 55], quiet: [22, 55], bypassed: ['bypassed', 30] },
          normal,
          quiet,
          bypassed,
        },
        null,
        2,
      ),
    );
    await stopMonitoring(rack);
    await start();
    await stopMonitoring(rack);
  }
  await btn(page, 'Project').click();
  const desk = page.getByRole('dialog', { name: 'Project desk' });
  const [down] = await Promise.all([
    page.waitForEvent('download'),
    btn(desk, 'Export JSON').click(),
  ]);
  const bytes = await readFile((await down.path())!);
  const reopened = parseProject(bytes.toString('utf8'));
  expect(
    reopened.studio.tracks.map((t) => t.nativeMonitor?.effect.parameters[parameterId]),
  ).toEqual([0.22, 0.55]);
  expect(reopened.studio.tracks.map((t) => !!t.nativeMonitor?.bypass)).toEqual([true, false]);
  await writeFile(info.outputPath('two-channel-monitors.chromaforge.json'), bytes);
  const fresh = await browser.newContext({ viewport: { width: 320, height: 720 } });
  try {
    const next = await fresh.newPage();
    if (!real) await installManifest(next, false);
    const restored = await openWithScore(next, url, bytes);
    for (const name of names)
      await expect(restored.getByRole('checkbox', { name, exact: true })).toBeChecked();
    await chooseParameter(restored, names[0]);
    await expect(
      restored.getByRole('spinbutton', { name: 'Live parameter percent', exact: true }),
    ).toHaveValue('22');
    await expect(btn(restored, 'Bypass channel effect')).toHaveAttribute('aria-pressed', 'true');
    await chooseParameter(restored, names[1]);
    await expect(
      restored.getByRole('spinbutton', { name: 'Live parameter percent', exact: true }),
    ).toHaveValue('55');
    await expect(btn(restored, 'Bypass channel effect')).toHaveAttribute('aria-pressed', 'false');
    const choice = restored.getByRole('combobox', { name: 'Effect channel', exact: true });
    const startButton = btn(restored, 'Start live track monitoring');
    await expect(startButton).toBeEnabled();
    for (const control of [choice, startButton]) {
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport();
      const rect = await control.boundingBox();
      expect(rect).toBeTruthy();
      expect(rect!.x).toBeGreaterThanOrEqual(0);
      expect(rect!.x + rect!.width).toBeLessThanOrEqual(321);
    }
    expect(
      await next.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    const exports = await exportPanel(next);
    const notice = exports.getByRole('region', { name: 'Desktop effects in this export' });
    await expect(notice).toContainText('High reed');
    await expect(notice).not.toContainText('Low reed');
    const format = exports.getByLabel('File to export');
    await format.selectOption('midi');
    await expect(notice).toHaveCount(0);
    await format.selectOption('stems');
    await expect(notice).toContainText('High reed');
    await btn(notice, 'Open print controls for High reed').click();
    const insert = next.locator('details.track-native-insert');
    await expect(insert.locator(':scope > summary')).toBeFocused();
    await expect(insert).toContainText('High reed');
    await insert
      .getByRole('combobox', { name: 'Effect parameter', exact: true })
      .selectOption(parameterId);
    await btn(insert, 'Use live channel settings').click();
    await expect(insert.getByRole('status')).toContainText('Live channel settings copied');
    await expect(
      insert.getByRole('spinbutton', { name: 'Parameter position (%)', exact: true }),
    ).toHaveValue('55');
    await btn(notice, 'Open live track effects').click();
    await expect(restored.locator(':scope > summary')).toBeFocused();
  } finally {
    await fresh.close();
  }
  const standalone = await browser.newContext();
  try {
    const portable = await standalone.newPage();
    const offlineRack = await openWithScore(portable, new URL(url).origin, bytes);
    const saved = offlineRack.getByRole('list', { name: 'Saved track effects' });
    await expect(saved.getByRole('listitem')).toHaveCount(2);
    await expect(saved.getByRole('listitem').filter({ hasText: 'Low reed' })).toContainText(
      'bypassed',
    );
    await btn(saved, 'Remove effect assignment from Low reed').click();
    await expect(saved.getByRole('listitem')).toHaveCount(1);
    await expect(saved).toContainText('High reed');
    await btn(portable, 'Project').click();
    const desk = portable.getByRole('dialog', { name: 'Project desk' });
    const [cleaned] = await Promise.all([
      portable.waitForEvent('download'),
      btn(desk, 'Export JSON').click(),
    ]);
    const result = parseProject(await readFile((await cleaned.path())!, 'utf8'));
    expect(result.studio.tracks[0].nativeMonitor).toBeUndefined();
    expect(result.studio.tracks[1].nativeMonitor?.effect.parameters[parameterId]).toBe(0.55);
    const drum = newTrack('drums', 'House kit', result.studio.tracks[0].patch);
    drum.clips[result.studio.scenes[0].id] = Object.values(demoStudio().tracks[0].clips)[0];
    drum.nativeMonitor = result.studio.tracks[1].nativeMonitor;
    result.studio.tracks.push(drum);
    await openWithScore(portable, new URL(url).origin, Buffer.from(JSON.stringify(result)));
    const exports = await exportPanel(portable);
    const notice = exports.getByRole('region', { name: 'Desktop effects in this export' });
    await expect(notice).toContainText('House kit');
    await expect(btn(notice, 'Record live mix')).toHaveCount(0);
    await btn(notice, 'Open print controls for House kit').click();
    const drumInsert = portable.locator('details.track-native-insert');
    await expect(drumInsert.locator(':scope > summary')).toBeFocused();
    await expect(drumInsert).toContainText('House kit');
    await expect(drumInsert).toContainText('open the desktop companion');
  } finally {
    await standalone.close();
  }
});
