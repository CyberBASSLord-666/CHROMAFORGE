import { dismissWavReceipt } from './wav-receipt';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { emptyStudio, newTrack, type StudioClip } from '../src/studio/model';
import { makeProject, FACTORY_PRESETS, defaultControllerSettings } from '../src/model';
import { defaultMidiSettings } from '../src/midi/settings';
import { emptyPhrase } from '../src/loop/phrase';

function toneClip(note: number): StudioClip {
  const phrase = emptyPhrase();
  phrase.bars = 1;
  phrase.layers = [
    {
      id: 'score',
      events: [
        { beat: 0, event: { type: 'noteOn', note, id: 'k', source: 'seq', velocity: 1 } },
        { beat: 3.75, event: { type: 'noteOff', note, id: 'k', source: 'seq' } },
      ],
    },
  ];
  return { kind: 'synth', phrase };
}
function waveTone(freq: number) {
  const rate = 22050,
    frames = rate * 2,
    bytes = Buffer.alloc(44 + frames * 2);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++)
    bytes.writeInt16LE(
      Math.round(0.1 * 32767 * Math.sin((2 * Math.PI * freq * i) / rate)),
      44 + 2 * i,
    );
  return bytes;
}
function session() {
  const state = emptyStudio(),
    scene = state.scenes[0];
  scene.name = 'Spectrum check';
  scene.bars = 1;
  const patch = {
    ...FACTORY_PRESETS[0],
    osc1: 'sine' as const,
    osc2: 'sine' as const,
    mix: 0,
    sub: 0,
    noise: 0,
    attack: 0.005,
    decay: 0.1,
    sustain: 0.85,
    release: 0.08,
    cutoff: 8800,
    resonance: 0.7,
    detune: 0,
    lfoDepth: 0,
    drive: 0,
    chorus: 0,
    delay: 0,
    reverb: 0,
  };
  const left = newTrack('synth', 'Left oscillator', patch),
    right = newTrack('synth', 'Right oscillator', patch);
  left.pan = -1;
  right.pan = 1;
  left.clips[scene.id] = toneClip(69);
  right.clips[scene.id] = toneClip(76);
  const imported = newTrack('sample', 'Local sample', patch);
  state.assets = [
    { id: 'sine880', name: 'Tone.wav', data: waveTone(880).toString('base64'), mime: 'audio/wav' },
  ];
  imported.clips[scene.id] = { kind: 'sample', assetId: 'sine880' };
  imported.gain = 0.5;
  state.tracks = [left, right, imported];
  state.arrangement = [{ id: 'sequence', sceneId: scene.id, repeats: 1 }];
  return makeProject(
    'Studio test',
    FACTORY_PRESETS[0],
    emptyPhrase(),
    defaultMidiSettings(),
    defaultControllerSettings(),
    state,
  );
}
async function downloadTake(page: Page) {
  const next = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Finish WAV', exact: true }).click();
  const file = await next;
  await dismissWavReceipt(page, file.suggestedFilename());
  return readFile((await file.path())!);
}
// Max magnitude of a Hann-windowed frequency projection over the recorded take.
function magnitude(buffer: Buffer, freq: number, ch: number) {
  const rate = buffer.readUInt32LE(24),
    frames = (buffer.length - 44) / 4,
    n = 3072;
  let maximum = 0;
  for (let start = 0; start + n < frames; start += n) {
    let re = 0,
      im = 0;
    for (let i = 0; i < n; i++) {
      const phase = (2 * Math.PI * freq * i) / rate;
      const x =
        buffer.readInt16LE(44 + 4 * (i + start) + ch * 2) *
        (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
      re += x * Math.cos(phase);
      im += x * Math.sin(phase);
    }
    maximum = Math.max(maximum, Math.hypot(re, im) / n);
  }
  return maximum;
}
test('independent synth and sample stems reach the stereo recorder with their own pitch, pan and solo', async ({
  page,
}) => {
  const project = session();
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'probe');
    localStorage.setItem(
      'chromaforge.session.v1.probe',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, project);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  const studio = page.getByRole('region', { name: 'Multitrack studio' });
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await studio.getByRole('button', { name: 'Launch Spectrum check', exact: true }).click();
  await expect(studio.getByText('Session live')).toBeVisible();
  await page.waitForTimeout(450);
  const mix = await downloadTake(page);
  expect(magnitude(mix, 440, 0)).toBeGreaterThan(200);
  expect(magnitude(mix, 659.255, 1)).toBeGreaterThan(200);
  expect(magnitude(mix, 440, 0)).toBeGreaterThan(5 * magnitude(mix, 440, 1));
  expect(magnitude(mix, 659.255, 1)).toBeGreaterThan(5 * magnitude(mix, 659.255, 0));
  expect(magnitude(mix, 880, 0)).toBeGreaterThan(50);
  await studio.getByRole('button', { name: 'Stop studio' }).click();
  await studio.getByRole('button', { name: 'Mixer', exact: true }).click();
  await studio.getByRole('button', { name: 'Solo Local sample' }).click();
  await studio.getByRole('button', { name: 'Session', exact: true }).click();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await studio.getByRole('button', { name: 'Launch Spectrum check', exact: true }).click();
  await expect(studio.getByText('Session live')).toBeVisible();
  await page.waitForTimeout(400);
  const single = await downloadTake(page);
  expect(magnitude(single, 880, 0)).toBeGreaterThan(50);
  expect(magnitude(single, 440, 0)).toBeLessThan(8);
  expect(magnitude(single, 659.255, 1)).toBeLessThan(8);
});

test('preset audition produces monitor sound without changing the selected patch or entering a take', async ({
  page,
}) => {
  // Meter the isolated monitor branch at the destination; the downloadable WAV
  // independently checks the capture branch. No audio nodes are mocked.
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    const install = function (this: AudioNode, ...args: unknown[]) {
      if (this instanceof WaveShaperNode && args[0] === this.context.destination) {
        const meter = this.context.createAnalyser();
        Reflect.apply(connect, this, [meter]);
        Object.assign(window, { auditionMeter: meter });
      }
      return Reflect.apply(connect, this, args);
    };
    AudioNode.prototype.connect = install as typeof connect;
  });
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Start audio', exact: true }).click();
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  const current = page.getByRole('button', {
    name: 'Browse presets, current preset Prism Current',
  });
  await current.click();
  await page.getByRole('button', { name: 'Audition Subduction', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const meter = (window as unknown as { auditionMeter?: AnalyserNode }).auditionMeter;
        if (!meter) return 0;
        const samples = new Float32Array(meter.fftSize);
        meter.getFloatTimeDomainData(samples);
        return samples.reduce((m, n) => Math.max(m, Math.abs(n)), 0);
      }),
    )
    .toBeGreaterThan(0.005);
  await page.keyboard.press('Escape');
  await expect(current).toBeVisible();
  const wav = await downloadTake(page);
  expect(wav.length).toBeGreaterThan(44);
  expect(wav.subarray(44).every((b) => b === 0)).toBeTruthy();
});

test('offline song and float stem share their timeline; a muted sampler stem retains trim, reverse, transpose and gain', async ({
  page,
}) => {
  const project = session(),
    studio = project.studio,
    track = studio.tracks[2],
    asset = studio.assets[0];
  studio.masterGain = 0;
  track.mute = true;
  // Two seconds. Inside the middle half-second, the amplitude increases by 4×.
  const bytes = Buffer.from(asset.data, 'base64'),
    frames = (bytes.length - 44) / 2;
  for (let i = 0; i < frames; i++) {
    const pos = i / frames;
    bytes.writeInt16LE(
      Math.round(
        (pos >= 0.625 && pos < 0.75 ? 0.4 : 0.1) *
          32767 *
          Math.sin((2 * Math.PI * 880 * i) / 22050),
      ),
      44 + 2 * i,
    );
  }
  asset.data = bytes.toString('base64');
  track.clips[studio.scenes[0].id] = {
    kind: 'sample',
    assetId: asset.id,
    trimStart: 0.5,
    trimEnd: 0.75,
    reverse: true,
    transpose: 12,
    gain: 0.8,
  };
  studio.scenes.unshift({ id: 'intro', name: 'Silent intro', bars: 1 });
  studio.arrangement.unshift({ id: 'rest', sceneId: 'intro', repeats: 1 });
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'probe');
    localStorage.setItem(
      'chromaforge.session.v1.probe',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, project);
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByText('Export song', { exact: true }).click();
  await page.getByLabel('Effects tail').selectOption('0');
  async function exportWav() {
    const result = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Render WAV', exact: true }).click();
    const file = await result;
    await dismissWavReceipt(page, file.suggestedFilename());
    return readFile((await file.path())!);
  }
  const master = await exportWav();
  expect(master.readUInt16LE(20)).toBe(1);
  expect(master.readUInt32LE(24)).toBe(44100);
  const sampleFrames = master.readUInt32LE(40) / 4;
  expect(sampleFrames).toBe(176400);
  expect(master.subarray(44).every((n) => n === 0)).toBeTruthy();
  await page.getByLabel('File to export').selectOption('track');
  await page.getByLabel('Stem track').selectOption(track.id);
  const stem = await exportWav();
  expect(stem.readUInt16LE(20)).toBe(3);
  expect(stem.readUInt16LE(34)).toBe(32);
  expect(stem.toString('ascii', 38, 42)).toBe('fact');
  expect(stem.readUInt32LE(46)).toBe(sampleFrames);
  expect(stem.readUInt32LE(54)).toBe(sampleFrames * 8);
  const level = (a: number, b: number) => {
    let energy = 0,
      cross = 0,
      last = 0;
    for (let i = a; i < b; i++) {
      const v = stem.readFloatLE(58 + i * 8);
      energy += v * v;
      if (v > 0 && last <= 0) cross++;
      last = v;
    }
    return { rms: Math.sqrt(energy / (b - a)), freq: (cross * 44100) / (b - a) };
  };
  expect(level(0, 88200).rms).toBe(0);
  const strong = level(88200 + 1200, 88200 + 4800),
    soft = level(88200 + 7200, 88200 + 10000),
    tail = level(88200 + 13000, 88200 + 22000);
  expect(strong.rms).toBeGreaterThan(0.03);
  expect(strong.rms).toBeGreaterThan(soft.rms * 3);
  expect(Math.abs(strong.freq - 1760)).toBeLessThan(24);
  expect(tail.rms).toBeLessThan(0.00001);
  await expect(page.getByRole('button', { name: 'Start audio', exact: true })).toBeVisible();
});

test('cancelling a long offline render downloads no partial take and permits another render', async ({
  page,
}) => {
  const project = session();
  project.phrase.bpm = 30;
  project.studio.arrangement[0].repeats = 15;
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'cancel');
    localStorage.setItem(
      'chromaforge.session.v1.cancel',
      JSON.stringify({ time: Date.now(), project: p }),
    );
  }, project);
  const downloads: string[] = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  await page.goto('./?workspace=legacy');
  await page.getByRole('button', { name: 'Studio', exact: true }).click();
  await page.getByText('Export song', { exact: true }).click();
  await page.getByRole('button', { name: 'Render WAV', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel export', exact: true }).click();
  await expect(page.getByText('Export cancelled.', { exact: true })).toBeVisible();
  expect(downloads).toEqual([]);
  const desk = page.getByRole('region', { name: 'Multitrack studio' });
  await desk.getByRole('button', { name: 'Arrange', exact: true }).click();
  await desk.getByLabel('Repeats for section 1').selectOption('1');
  await page.getByLabel('Effects tail').selectOption('0');
  const complete = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Render WAV', exact: true }).click();
  const bytes = await readFile((await (await complete).path())!);
  expect(bytes.readUInt32LE(40)).toBe(8 * 44100 * 4);
  expect(downloads.length).toBe(1);
});
