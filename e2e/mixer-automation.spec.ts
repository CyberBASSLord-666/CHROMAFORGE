import { test, expect, type Page, type Locator } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { makeProject, FACTORY_PRESETS } from '../src/model';
import { emptyStudio, newTrack } from '../src/studio/model';
import { defaultRouting, directRoute } from '../src/studio/routing';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyTimeline } from '../src/timeline/model';
import { dismissWavReceipt } from './wav-receipt';
function tone(hz: number, seconds: number) {
  const rate = 16000,
    frames = rate * seconds,
    buf = Buffer.alloc(44 + frames * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++)
    buf.writeInt16LE(
      Math.round(32767 * 0.12 * Math.sin((2 * Math.PI * hz * i) / rate)),
      44 + 2 * i,
    );
  return buf;
}
// The second section starts at song time 3.5 s (one beat at 120 BPM, three at 60).
// A burst baked into the linked source dates the capture independently of every mixer lane.
const seekSongSeconds = 3.5;
const marker = { hz: 2000, secondsFromSeek: 0.66, duration: 0.12 };
function markedReference() {
  const wav = tone(1200, 8);
  const rate = wav.readUInt32LE(24);
  const start = Math.round((seekSongSeconds + marker.secondsFromSeek) * rate);
  const end = start + Math.round(marker.duration * rate);
  for (let i = start; i < end; i++) {
    wav.writeInt16LE(
      Math.round(32767 * 0.12 * Math.sin((2 * Math.PI * marker.hz * i) / rate)),
      44 + i * 2,
    );
  }
  return wav;
}
function strength(w: Buffer, hz: number, sec: number, ch: number, seconds = 0.04) {
  const float = w.readUInt16LE(20) === 3,
    off = float ? 58 : 44,
    bytes = float ? 4 : 2,
    sr = w.readUInt32LE(24),
    n = Math.round(sr * seconds),
    start = Math.round(sec * sr);
  let re = 0,
    im = 0;
  for (let i = 0; i < n; i++) {
    const k = off + (2 * (i + start) + ch) * bytes,
      val = float ? w.readFloatLE(k) : w.readInt16LE(k) / 32768;
    re += val * Math.cos((i * hz * 2 * Math.PI) / sr);
    im += val * Math.sin((i * hz * 2 * Math.PI) / sr);
  }
  return (Math.hypot(re, im) * 2) / n;
}
async function measureSectionChase(wav: Buffer) {
  expect([wav.readUInt16LE(20), wav.readUInt16LE(22), wav.readUInt16LE(34)]).toEqual([1, 2, 16]);
  expect(wav.toString('ascii', 36, 40)).toBe('data');
  expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
  const rate = wav.readUInt32LE(24);
  const frames = (wav.length - 44) / 4; // The live recorder returns stereo PCM16.
  const length = frames / rate;
  const hop = 0.005,
    window = 0.01;
  const markerWindows: number[] = [];
  for (let i = 0; i * hop + window <= length; i++) {
    if (strength(wav, marker.hz, i * hop, 0, window) > 0.025) markerWindows.push(i);
  }
  // Keep the marker scan even if the reference is missing, clipped, or fragmented.
  await writeFile(
    test.info().outputPath('live-section-chase-measurements.json'),
    JSON.stringify(
      {
        rate,
        frames,
        hopSeconds: hop,
        windowSeconds: window,
        sourceMarker: marker,
        binsAboveThreshold: markerWindows,
      },
      null,
      2,
    ),
  );
  expect(
    markerWindows.length,
    'Recorded the independent 2 kHz musical time marker',
  ).toBeGreaterThan(0);
  const first = markerWindows[0],
    last = markerWindows[markerWindows.length - 1];
  expect(markerWindows.length, 'One uninterrupted time marker').toBe(last - first + 1);
  const width = markerWindows.length * hop;
  expect(Math.abs(width - marker.duration), 'Full marker width in the decoded WAV').toBeLessThan(
    0.015,
  );
  // Balance both marker edges. Threshold crossing on either edge alone depends on the analysis window.
  const markerCenter = ((first + last) * hop + window) / 2;
  const origin = markerCenter - marker.duration / 2 - marker.secondsFromSeek;
  expect(origin, 'Capture started at or before playback').toBeGreaterThanOrEqual(-hop);
  expect(origin + 0.86 + 0.04, 'Recorded the entire post-marker window').toBeLessThan(length);
  const at = (hz: number, beatSeconds: number, channel: number) =>
    strength(wav, hz, origin + beatSeconds, channel);
  // The master must open half a second after seeking to beat four at 60 BPM.
  // Use the first audible frame, independently of the marker used to date the seek.
  let onset = -1;
  for (let i = 0; i < frames; i++) {
    if (
      Math.max(Math.abs(wav.readInt16LE(44 + i * 4)), Math.abs(wav.readInt16LE(46 + i * 4))) > 160
    ) {
      onset = i;
      break;
    }
  }
  const spectrum = (time: number) => ({
    secondsFromSeek: time,
    frame: Math.round((origin + time) * rate),
    trackA: at(400, time, 0) + at(400, time, 1),
    trackB: at(800, time, 1),
    linked: at(1200, time, 0),
  });
  return {
    rate,
    frames,
    markerStartFrame: Math.round((markerCenter - marker.duration / 2) * rate),
    markerWidthSeconds: width,
    markerWindowCount: markerWindows.length,
    inferredPlaybackStartFrame: Math.round(origin * rate),
    firstAudibleFrame: onset,
    gateSecondsFromSeek: onset / rate - origin,
    fixedWindow400Hz: strength(wav, 400, 0.8, 0) + strength(wav, 400, 0.8, 1),
    quiet: [0.14, 0.42].map(spectrum),
    settled: [0.56, 0.86].map(spectrum),
  };
}
async function saveWav(page: Page, btn: Locator) {
  const [down] = await Promise.all([page.waitForEvent('download'), btn.click()]);
  await dismissWavReceipt(page, down.suggestedFilename());
  return readFile((await down.path())!);
}
function setup(withLanes: boolean) {
  const s = emptyStudio();
  s.scenes[0].bars = 1;
  const scene = s.scenes[0].id;
  s.routing = { ...defaultRouting, groups: [], crossfader: 0.5 };
  for (const [i, hz] of [400, 800].entries()) {
    const id = i ? 'b' : 'a',
      t = newTrack('sample', 'Tone ' + id.toUpperCase(), FACTORY_PRESETS[0]);
    t.id = id;
    const asset = {
      id: 'wav' + id,
      name: 'Tone ' + hz,
      mime: 'audio/wav',
      data: tone(hz, 5).toString('base64'),
    };
    s.assets.push(asset);
    s.tracks.push(t);
    t.clips[scene] = { kind: 'sample', assetId: asset.id };
    t.gain = i ? 0.5 : 0.8;
    t.pan = i ? 1 : 0;
    t.route = { ...directRoute, side: i ? 'B' : 'A' };
  }
  s.arrangement = [
    { id: 'first', sceneId: scene, repeats: 1 },
    { id: 'second', sceneId: scene, repeats: 1 },
  ];
  s.conductor = {
    tempo: [
      { beat: 0, bpm: 120 },
      { beat: 1, bpm: 60 },
    ],
    meter: [],
  };
  if (withLanes)
    s.automation = [
      {
        target: 'gain',
        trackId: 'a',
        points: [
          { beat: 0, value: 0.4, curve: 'linear' },
          { beat: 2, value: 0.8, curve: 'hold' },
        ],
      },
      {
        target: 'pan',
        trackId: 'a',
        points: [
          { beat: 0, value: -1, curve: 'hold' },
          { beat: 2, value: 1, curve: 'hold' },
        ],
      },
      {
        target: 'crossfader',
        points: [
          { beat: 0, value: 0, curve: 'hold' },
          { beat: 1, value: 0.5, curve: 'linear' },
          { beat: 3, value: 1, curve: 'hold' },
        ],
      },
      {
        target: 'masterGain',
        points: [
          { beat: 0, value: 1, curve: 'hold' },
          { beat: 2, value: 0.5, curve: 'hold' },
          { beat: 3, value: 0, curve: 'hold' },
          { beat: 4.5, value: 1, curve: 'hold' },
        ],
      },
    ];
  return makeProject(
    'Mixer lanes',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    s,
    undefined,
    emptyTimeline(),
  );
}
async function open(page: Page, withLanes: boolean, project = setup(withLanes)) {
  await page.addInitScript((p) => {
    if (localStorage.getItem('chromaforge.last-session')) return;
    localStorage.setItem('chromaforge.last-session', 'mix-test');
    localStorage.setItem(
      'chromaforge.session.v1.mix-test',
      JSON.stringify({ project: p, time: Date.now() }),
    );
  }, project);
  await page.goto('./?workspace=legacy');
}
test('author a ramp using exact values, drag its endpoint, undo the gesture, audition and reopen the named session', async ({
  page,
}) => {
  await open(page, false);
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const editor = page.locator('.mix-auto');
  await editor.locator('summary').click();
  await editor.getByLabel('Mixer automation lane').selectOption('gain/a');
  await editor.getByLabel('Mixer point value percent').fill('20');
  await editor.getByRole('button', { name: 'Add mixer point' }).click();
  await editor.getByLabel('Mixer automation point').selectOption('new');
  await editor.getByLabel('Mixer point beat').fill('4');
  await editor.getByLabel('Mixer point value percent').fill('80');
  await editor.getByLabel('Mixer point curve').selectOption('hold');
  await editor.getByRole('button', { name: 'Add mixer point' }).click();
  const graph = editor.getByRole('img', { name: 'Mixer automation graph' });
  await graph.scrollIntoViewIfNeeded();
  const b = (await graph.boundingBox())!,
    x = (beat: number) => b.x + (b.width * (14 + ((800 - 28) * beat) / 8)) / 800,
    y = (value: number) => b.y + (b.height * (14 + (1 - value) * (180 - 28))) / 180;
  await page.mouse.move(x(4), y(0.8));
  await page.mouse.down();
  await page.mouse.move(x(3), y(0.6), { steps: 5 });
  await page.mouse.up();
  await expect(editor.getByLabel('Mixer point beat')).toHaveValue('3');
  await page.getByRole('button', { name: 'Undo Studio edit', exact: true }).click();
  await expect(
    editor.getByLabel('Mixer automation point').locator('option', { hasText: 'Beat 4' }),
  ).toHaveCount(1);
  await page.getByRole('button', { name: 'Redo Studio edit', exact: true }).click();
  await editor.getByRole('button', { name: 'Audition from beat' }).click();
  await expect(editor.getByText('Looping the rendered stereo selection.')).toBeVisible();
  await editor.getByRole('button', { name: 'Stop point audition' }).click();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Project desk' });
  await d.getByLabel('Session name').fill('Stored mixer curve');
  await d.getByRole('button', { name: 'Save project', exact: true }).click();
  await expect(d.getByRole('button', { name: /Stored mixer curve/ })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await editor.locator('summary').click();
  await editor.getByLabel('Mixer automation lane').selectOption('gain/a');
  await editor.getByLabel('Mixer automation point').selectOption('3');
  expect(Number(await editor.getByLabel('Mixer point value percent').inputValue())).toBeCloseTo(
    60,
    0,
  );
  await expect(editor.getByLabel('Mixer point curve')).toHaveValue('hold');
});
test('independent PCM analysis verifies track and master envelopes, held pan, equal-power crossfade, linked Timeline and a mid-song chase', async ({
  page,
}) => {
  await open(page, true);
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await page
    .getByLabel('Import timeline audio file')
    .setInputFiles({ name: 'Reference.wav', mimeType: 'audio/wav', buffer: markedReference() });
  await expect(page.locator('.take-status')).toContainText('added at beat');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const exp = page.locator('.studio-exports');
  await exp.locator('summary').click();
  await exp.getByLabel('Effects tail').selectOption('0');
  const render = () => saveWav(page, exp.getByRole('button', { name: 'Render WAV', exact: true }));
  const master = await render();
  await exp.getByLabel('File to export').selectOption('track');
  await exp.getByLabel('Stem track').selectOption('a');
  const stem = await render();
  const amp = (w: Buffer, h: number, t: number, c: number) => strength(w, h, t, c);
  // Sums stay well below the master limiter threshold. Requested frequencies complete
  // integral cycles in each analysis window; no DOM meter is used as an oracle.
  const a0 = amp(stem, 400, 0.22, 0),
    a1 = amp(stem, 400, 0.72, 0),
    a2 = amp(stem, 400, 1.75, 1);
  expect(a0).toBeGreaterThan(0.015);
  expect(a1 / a0).toBeCloseTo(0.646 / 0.493, 1);
  expect(a2 / a0).toBeCloseTo(0.8 / 0.493, 1);
  expect(amp(stem, 400, 0.22, 1)).toBeLessThan(0.0002);
  expect(amp(stem, 400, 1.75, 0)).toBeLessThan(0.0002);
  // The native master compressor applies a constant makeup gain even below
  // threshold; isolated float stems use a unity compressor. Calibrate at hard A.
  const makeup = amp(master, 400, 0.22, 0) / a0;
  expect(makeup).toBeGreaterThan(0.9);
  expect(makeup).toBeLessThan(1.6);
  expect(a0).toBeCloseTo(0.12 * 0.493, 2);
  expect(amp(master, 400, 0.72, 0) / a1 / makeup).toBeCloseTo(Math.cos((0.56 * Math.PI) / 2), 1);
  expect(amp(master, 400, 1.75, 1) / a2 / makeup).toBeCloseTo(
    0.5 * Math.cos((0.815 * Math.PI) / 2),
    1,
  );
  expect(amp(master, 800, 0.22, 1)).toBeLessThan(0.001);
  expect(amp(master, 800, 0.72, 1)).toBeGreaterThan(0.01);
  const linear = amp(master, 1200, 0.22, 0);
  expect(linear).toBeGreaterThan(0.025);
  expect(amp(master, 1200, 1.75, 0) / linear).toBeCloseTo(0.5, 2);
  for (const h of [400, 800, 1200])
    for (let c = 0; c < 2; c++) expect(amp(master, h, 2.75, c)).toBeLessThan(0.0002);
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  // Exercise recorder pre-roll explicitly. Capturing can precede transport by an arbitrary interval.
  await page.waitForTimeout(240);
  await page.getByRole('button', { name: 'Play from section 2' }).click();
  await expect(page.getByText('Arrangement live', { exact: true })).toBeVisible();
  await page.waitForTimeout(1300);
  const live = await saveWav(page, page.getByRole('button', { name: 'Finish WAV', exact: true }));
  await writeFile(test.info().outputPath('live-section-chase.wav'), live);
  const chase = await measureSectionChase(live);
  await writeFile(
    test.info().outputPath('live-section-chase-measurements.json'),
    JSON.stringify(chase, null, 2),
  );
  expect(Math.abs(chase.gateSecondsFromSeek - 0.5), 'Master opens at beat 4.5').toBeLessThan(0.015);
  for (const window of chase.quiet) {
    expect(window.trackA).toBeLessThan(0.002);
    expect(window.trackB).toBeLessThan(0.001);
    expect(window.linked).toBeLessThan(0.001);
  }
  for (const window of chase.settled) {
    expect(window.trackA, 'Hard B excludes 400 Hz in both channels').toBeLessThan(0.002);
    expect(window.trackB, '800 Hz right-hand track is present').toBeGreaterThan(0.02);
    expect(window.linked, 'Original 1.2 kHz linked Timeline signal resumes').toBeGreaterThan(0.025);
  }
});

test('fractional hold boundaries retain their sample-frame interval across a tempo marker', async ({
  page,
}) => {
  const s = emptyStudio(),
    scene = s.scenes[0].id,
    t = newTrack('sample', 'Gate measurement', FACTORY_PRESETS[0]);
  t.id = 'constant';
  t.pan = -1;
  const data = tone(100, 5);
  for (let i = 44; i < data.length; i += 2) data.writeInt16LE(4096, i);
  s.assets = [
    { id: 'dc', name: 'Constant reference', mime: 'audio/wav', data: data.toString('base64') },
  ];
  t.clips[scene] = { kind: 'sample', assetId: 'dc' };
  s.tracks = [t];
  s.arrangement = [{ id: 'take', sceneId: scene, repeats: 1 }];
  s.conductor = {
    tempo: [
      { beat: 0, bpm: 120 },
      { beat: 1, bpm: 60 },
    ],
    meter: [],
  };
  const start = 0.34127,
    end = 1.74321;
  s.automation = [
    {
      target: 'gain',
      trackId: t.id,
      points: [
        { beat: 0, value: 0, curve: 'hold' },
        { beat: start, value: 1, curve: 'hold' },
        { beat: end, value: 0, curve: 'hold' },
      ],
    },
  ];
  const project = makeProject(
    'Frame gate',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    s,
  );
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'frame');
    localStorage.setItem(
      'chromaforge.session.v1.frame',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, project);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const exp = page.locator('.studio-exports');
  await exp.locator('summary').click();
  await exp.getByLabel('File to export').selectOption('track');
  await exp.getByLabel('Effects tail').selectOption('0');
  const w = await saveWav(page, exp.getByRole('button', { name: 'Render WAV', exact: true })),
    sr = w.readUInt32LE(24);
  let up = -1,
    down = -1;
  for (let i = 0; i < (w.length - 58) / 8; i++) {
    const sample = w.readFloatLE(58 + i * 8);
    if (sample > 0.06 && up < 0) up = i;
    else if (up >= 0 && sample <= 0.06) {
      down = i;
      break;
    }
  }
  expect(up / sr).toBeGreaterThan(start * 0.5 - 0.002);
  expect(up / sr).toBeLessThan(start * 0.5 + 0.012);
  expect(down).toBeGreaterThan(up);
  const expected = (0.5 + end - 1 - start * 0.5) * sr;
  expect(Math.abs(down - up - expected)).toBeLessThanOrEqual(1.01);
});
test('synth and drum tracks apply their own held mutes and reopen clearly in their isolated WAVs', async ({
  page,
}) => {
  const s = emptyStudio(),
    scene = s.scenes[0].id,
    keys = newTrack('synth', 'Soft keys', FACTORY_PRESETS[0]),
    drums = newTrack('drums', 'Punch', FACTORY_PRESETS[0]);
  keys.id = 'keys';
  drums.id = 'kit';
  const phrase = emptyPhrase();
  phrase.layers = [
    {
      id: 'synth',
      events: [
        { beat: 0, event: { type: 'noteOn', source: 'keys', id: 'one', note: 60, velocity: 0.9 } },
        { beat: 1, event: { type: 'noteOff', source: 'keys', id: 'one', note: 60 } },
        { beat: 3, event: { type: 'noteOn', source: 'keys', id: 'two', note: 67, velocity: 0.9 } },
        { beat: 5, event: { type: 'noteOff', source: 'keys', id: 'two', note: 67 } },
      ],
    },
  ];
  keys.clips[scene] = { kind: 'synth', phrase };
  drums.clips[scene] = {
    kind: 'drums',
    beats: 8,
    hits: [0, 1, 2, 3, 4].map((beat) => ({ beat, note: 36, velocity: 115 })),
  };
  s.tracks = [keys, drums];
  s.arrangement = [{ id: 'take', sceneId: scene, repeats: 1 }];
  s.automation = s.tracks.map((t) => ({
    target: 'gain',
    trackId: t.id,
    points: [
      { beat: 0, value: 0.8, curve: 'hold' },
      { beat: 1, value: 0, curve: 'hold' },
      { beat: 3, value: 0.75, curve: 'hold' },
    ],
  }));
  const p = makeProject(
    'Synth + drum mutes',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    s,
  );
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'tr');
    localStorage.setItem(
      'chromaforge.session.v1.tr',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, p);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const exp = page.locator('.studio-exports');
  await exp.locator('summary').click();
  await exp.getByLabel('File to export').selectOption('track');
  await exp.getByLabel('Effects tail').selectOption('0');
  for (const id of ['keys', 'kit']) {
    await exp.getByLabel('Stem track').selectOption(id);
    const w = await saveWav(page, exp.getByRole('button', { name: 'Render WAV', exact: true }));
    const peak = (seconds: number) => {
      let peak = 0;
      const sr = w.readUInt32LE(24);
      for (let i = Math.round(sr * seconds); i < Math.round(sr * (seconds + 0.1)); i++)
        peak = Math.max(peak, Math.abs(w.readFloatLE(58 + i * 8)));
      return peak;
    };
    expect(peak(0.025)).toBeGreaterThan(0.005);
    expect(peak(0.55)).toBeLessThan(0.00001);
    expect(peak(1.535)).toBeGreaterThan(0.005);
  }
});

test.describe('touch automation', () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 640 } });
  test('drag a mixer point on a phone, then set its exact value from the form', async ({
    page, browserName,
  }) => {
    await open(page, true);
    await page.getByRole('button', { name: 'Studio', exact: true }).tap();
    await page.getByRole('button', { name: 'Arrange', exact: true }).tap();
    const panel = page.locator('.mix-auto');
    await panel.locator('summary').tap();
    await panel.getByLabel('Mixer automation lane').selectOption('gain/a');
    const svg = panel.getByRole('img', { name: 'Mixer automation graph' });
    await svg.scrollIntoViewIfNeeded();
    const box = (await svg.boundingBox())!,
      x = (beat: number) => box.x + (box.width * (14 + ((800 - 28) * beat) / 8)) / 800,
      y = (level: number) => box.y + (box.height * (14 + (1 - level) * (180 - 28))) / 180;
    if (browserName === 'chromium') {
      const cdp = await page.context().newCDPSession(page);
      try {
        for (const [type, beat, value] of [
          ['touchStart', 2, 0.8], ['touchMove', 2.5, 0.7],
          ['touchMove', 3, 0.6], ['touchEnd', 0, 0],
        ] as const) {
          await cdp.send('Input.dispatchTouchEvent', {
            type, touchPoints: type === 'touchEnd' ? [] : [{ x: x(beat), y: y(value) }],
          });
        }
      } finally {
        await cdp.detach();
      }
    } else {
      // WebKit provides trusted touch taps and pointer drags through separate
      // automation APIs. Exercise both at the same phone-sized coordinates.
      await page.touchscreen.tap(x(2), y(0.8));
      await expect(panel.getByLabel('Mixer point beat')).toHaveValue('2');
      await page.mouse.move(x(2), y(0.8));
      await page.mouse.down();
      await page.mouse.move(x(3), y(0.6), { steps: 4 });
      await page.mouse.up();
    }
    await expect(panel.getByLabel('Mixer point beat')).toHaveValue('3');
    await panel.getByLabel('Mixer point value percent').fill('61.235');
    await panel.getByRole('button', { name: 'Update mixer point' }).tap();
    await expect(panel.getByLabel('Mixer point value percent')).toHaveValue('61.235');
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
  });
});

test('the master envelope gates the shared return after a source ends and allows its later echo to emerge', async ({
  page,
}) => {
  const s = emptyStudio(),
    scene = s.scenes[0].id,
    t = newTrack('sample', 'Impulse', FACTORY_PRESETS[0]);
  const asset = {
    id: 'tone',
    name: 'Short tone',
    mime: 'audio/wav',
    data: tone(500, 0.12).toString('base64'),
  };
  s.assets = [asset];
  t.clips[scene] = { kind: 'sample', assetId: asset.id };
  t.route = { ...directRoute, echo: 1 };
  s.tracks = [t];
  s.routing = { ...defaultRouting, echoGain: 1, delayBeats: 1, feedback: 0.65 };
  s.arrangement = [{ id: 'intro', sceneId: scene, repeats: 1 }];
  s.automation = [
    {
      target: 'masterGain',
      points: [
        { beat: 0, value: 1, curve: 'hold' },
        { beat: 0.5, value: 0, curve: 'hold' },
        { beat: 1.5, value: 1, curve: 'hold' },
      ],
    },
  ];
  const p = makeProject(
    'Echo master',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    undefined,
    s,
  );
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'echo');
    localStorage.setItem(
      'chromaforge.session.v1.echo',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, p);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const exp = page.locator('.studio-exports');
  await exp.locator('summary').click();
  await exp.getByLabel('Effects tail').selectOption('0');
  const mix = await saveWav(page, exp.getByRole('button', { name: 'Render WAV', exact: true }));
  expect(strength(mix, 500, 0.035, 0)).toBeGreaterThan(0.02);
  expect(strength(mix, 500, 0.535, 0)).toBeLessThan(0.0001);
  expect(strength(mix, 500, 1.035, 0)).toBeGreaterThan(0.005);
});

test('native EQ, echo send, return level and feedback envelopes change measured master and stem PCM', async ({
  page,
}, testInfo) => {
  const project = setup(false),
    s = project.studio,
    [eq, pulse] = s.tracks;
  s.conductor = { tempo: [{ beat: 0, bpm: 120 }], meter: [] };
  s.routing = { ...defaultRouting, delayBeats: 0.75, feedback: 0, echoGain: 0 };
  eq.route = { ...directRoute };
  eq.pan = 1;
  pulse.route = { ...directRoute };
  pulse.pan = -1;
  // The dry 800 Hz burst ends before the first 250 ms echo.
  const burst = tone(800, 1);
  burst.fill(0, 44 + 1600 * 2);
  s.assets.find((a) => a.id === 'wavb')!.data = burst.toString('base64');
  const hold = (beat: number, value: number) => ({ beat, value, curve: 'hold' as const });
  s.automation = [
    { trackId: eq.id, target: 'midHz', points: [hold(0, 400)] },
    { trackId: eq.id, target: 'mid', points: [hold(0, 0), hold(1, 6), hold(2, -6)] },
    { trackId: pulse.id, target: 'echoSend', points: [hold(0, 0), hold(4, 1)] },
    { target: 'echoGain', points: [hold(0, 0), hold(4.2, 1), hold(5.4, 0)] },
    { target: 'feedback', points: [hold(0, 0), hold(4, 0.6)] },
    { target: 'delayBeats', points: [hold(0, 0.5)] },
  ];
  await open(page, false, project);
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const exp = page.locator('.studio-exports');
  await exp.locator('summary').click();
  await exp.getByLabel('Effects tail').selectOption('0');
  const render = () => saveWav(page, exp.getByRole('button', { name: 'Render WAV', exact: true }));
  const master = await render();
  const eqBand = [0.22, 0.72, 1.22].map((t) => strength(master, 400, t, 1));
  expect(eqBand[1] / eqBand[0]).toBeCloseTo(10 ** (6 / 20), 1);
  expect(eqBand[2] / eqBand[0]).toBeCloseTo(10 ** (-6 / 20), 1);
  await exp.getByLabel('File to export').selectOption('track');
  await exp.getByLabel('Stem track').selectOption('b');
  const stem = await render();
  const echoes = (wav: Buffer) =>
    [0.27, 2.02, 2.27, 2.52, 2.77].map((t) => strength(wav, 800, t, 0));
  for (const measured of [echoes(master), echoes(stem)]) {
    const [muted, dry, first, second, closed] = measured;
    expect(muted).toBeLessThan(0.0004);
    expect(dry).toBeGreaterThan(0.01);
    expect(first / dry).toBeCloseTo(1, 1);
    expect(second / first).toBeGreaterThan(0.45);
    expect(second / first).toBeLessThan(0.7);
    expect(closed).toBeLessThan(0.0004);
  }
  await writeFile(
    testInfo.outputPath('effects-pcm.json'),
    JSON.stringify({
      eq400Hz: eqBand,
      masterEcho800Hz: echoes(master),
      stemEcho800Hz: echoes(stem),
    }),
  );
});

test('draw a continuous EQ gesture in native dB and undo the complete pass', async ({ page }) => {
  await open(page, false);
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const editor = page.locator('.mix-auto');
  await editor.locator('summary').click();
  await editor.getByLabel('Mixer automation lane').selectOption('mid/a');
  await expect(editor.getByLabel('Mixer point value dB')).toHaveValue('0');
  await editor.getByLabel('Mixer point curve').selectOption('exponential');
  await editor.getByLabel('Draw a continuous gesture').check();
  const graph = editor.getByRole('img',{name:'Mixer automation graph'});
  await graph.scrollIntoViewIfNeeded();
  const b = (await graph.boundingBox())!;
  await page.mouse.move(b.x+b.width*.14,b.y+b.height*.7);
  await page.mouse.down();
  await page.mouse.move(b.x+b.width*.72,b.y+b.height*.22,{steps:14});
  await page.mouse.up();
  await expect.poll(()=>graph.locator('circle').count()).toBeGreaterThan(6);
  await expect(editor.getByLabel('Mixer point curve')).toHaveValue('exponential');
  await page.getByRole('button',{name:'Undo Studio edit'}).click();
  await expect(graph.locator('circle')).toHaveCount(0);
});
