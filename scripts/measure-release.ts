/** Run against the built instrument. The probe observes its real post-master audio on the audio clock. */
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { platform, release } from 'node:os';
import { performance } from 'node:perf_hooks';
import { chromium } from '@playwright/test';
import { makeProject, FACTORY_PRESETS } from '../src/model/index';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import { legacyURL } from '../e2e/legacy-url.mjs';

const target = legacyURL(process.env.CHROMAFORGE_URL ?? 'http://127.0.0.1:4173');
const folder = resolve(process.argv[2] ?? 'measurement-output');
await mkdir(folder, { recursive: true });
const native = await chromium.launch({
  executablePath: process.env.CHROMAFORGE_BROWSER,
  headless: true,
  args: process.env.CHROMAFORGE_EDGE_SHELL ? ['--headless=old'] : [],
});
const context = await native.newContext({
  acceptDownloads: true,
  viewport: { width: 1280, height: 720 },
});
try {
  const probeContext = await native.newContext();
  const capability = await probeContext.newPage();
  await capability.goto(target);
  try {
    await probeContext.grantPermissions(['midi']);
  } catch {}
  const ports = await capability.evaluate(async () => {
    if (!navigator.requestMIDIAccess) return { status: 'unsupported' };
    try {
      const access = await Promise.race([
        navigator.requestMIDIAccess(),
        new Promise<never>((_, no) => setTimeout(() => no(Error('No MIDI response in 3 s')), 3000)),
      ]);
      return { status: 'available', inputs: access.inputs.size, outputs: access.outputs.size };
    } catch (e) {
      return { status: e instanceof Error ? e.name : 'error' };
    }
  });
  await probeContext.close();
  const project = makeProject(
    'Impulse timing',
    {
      ...FACTORY_PRESETS[0],
      osc1: 'sine',
      mix: 0,
      sub: 0,
      noise: 0,
      attack: 0.002,
      decay: 0.04,
      sustain: 0.75,
      release: 0.02,
      drive: 0,
      chorus: 0,
      delay: 0,
      reverb: 0,
      cutoff: 10000,
    },
    emptyPhrase(),
    defaultMidiSettings(),
  );
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((p) => {
    localStorage.setItem('chromaforge.last-session', 'bench');
    localStorage.setItem(
      'chromaforge.session.v1.bench',
      JSON.stringify({ time: Date.now(), project: p }),
    );
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (...args: Parameters<typeof connect>) {
      if (this instanceof AnalyserNode && args[0] === this.context.destination)
        (window as any).meterTap = this;
      return Reflect.apply(connect, this, args);
    } as typeof connect;
  }, project);
  const opening = performance.now();
  await page.goto(target);
  const start = page.getByRole('button', { name: 'Start audio', exact: true });
  await start.waitFor();
  const interactiveMs = performance.now() - opening;
  const begin = performance.now();
  await start.click();
  await page.getByRole('button', { name: 'Audio on', exact: true }).waitFor();
  const activateMs = performance.now() - begin;
  await page.evaluate(async () => {
    const tap = (window as any).meterTap as AnalyserNode;
    if (!tap) throw Error('The master analyser is missing');
    const ctx = tap.context as AudioContext;
    const module = URL.createObjectURL(
      new Blob(
        [
          `class Onsets extends AudioWorkletProcessor {
     constructor(){super();this.quiet=sampleRate;}
     process(inputs,outs){const s=inputs[0][0];if(s)for(let i=0;i<s.length;i++){
       if(Math.abs(s[i])>.006){if(this.quiet>sampleRate*.065)this.port.postMessage(currentFrame+i);this.quiet=0;}
       else this.quiet++;
     }return true;}
   }registerProcessor('test-master-onsets',Onsets)`,
        ],
        { type: 'text/javascript' },
      ),
    );
    await ctx.audioWorklet.addModule(module);
    URL.revokeObjectURL(module);
    const probe = new AudioWorkletNode(ctx, 'test-master-onsets');
    tap.connect(probe);
    probe.connect(ctx.destination);
    const data = ((window as any).measurement = {
      keys: [] as number[],
      frames: [] as number[],
      rate: ctx.sampleRate,
      reportedBaseLatency: ctx.baseLatency,
      reportedOutputLatency: ctx.outputLatency,
    });
    probe.port.onmessage = (e) => data.frames.push(e.data);
    addEventListener(
      'keydown',
      (e) => {
        if (e.code === 'KeyA' && !e.repeat) data.keys.push(ctx.currentTime);
      },
      true,
    );
  });
  await page.getByRole('button', { name: 'Record WAV', exact: true }).click();
  await page.getByRole('button', { name: 'Finish WAV', exact: true }).waitFor();
  for (let i = 0; i < 24; i++) {
    await page.keyboard.down('a');
    await page.waitForTimeout(85);
    await page.keyboard.up('a');
    await page.waitForTimeout(190 + (i % 4) * 13);
  }
  const take = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Finish WAV', exact: true }).click();
  const dl = await take;
  const wav = join(folder, 'input-timing.wav');
  await dl.saveAs(wav);
  const measured = (await page.evaluate(() => (window as any).measurement)) as {
    keys: number[];
    frames: number[];
    rate: number;
    reportedBaseLatency: number;
    reportedOutputLatency: number;
  };
  assert.equal(measured.keys.length, 24);
  assert.equal(measured.frames.length, 24);
  const ms = measured.frames.map((f, i) => 1000 * (f / measured.rate - measured.keys[i]));
  assert(
    ms.every((n) => n >= -10 && n < 250),
    'An attack did not match its input event',
  );
  function stats(values: number[]) {
    const a = values.slice().sort((a, b) => a - b);
    return {
      min: a[0],
      median: (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2,
      p95: a[Math.ceil(0.95 * a.length) - 1],
      max: a.at(-1),
    };
  }
  const intervals = ms.slice(1).map((v, i) => Math.abs(v - ms[i]));
  const independent = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_name,sample_rate,channels,duration',
      '-of',
      'json',
      wav,
    ],
    { encoding: 'utf8' },
  );
  const metadata = independent.status === 0 ? JSON.parse(independent.stdout).streams[0] : null;
  if (metadata) {
    assert.equal(metadata.channels, 2);
    assert.equal(metadata.codec_name, 'pcm_s16le');
  }
  const version = process.env.CHROMAFORGE_VERSION ?? JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ).version;
  const result = {
    version,
    workspace: 'legacy',
    date: new Date().toISOString(),
    platform: platform() + ' ' + release(),
    browser: native.version(),
    sampleRate: measured.rate,
    nativeMidi: ports,
    coldInteractiveMs: Math.round(interactiveMs),
    startAudioMs: Math.round(activateMs),
    keys: 24,
    eventToMasterOnsetMs: stats(ms),
    absoluteInterOnsetErrorMs: stats(intervals),
    reportedBaseLatency: measured.reportedBaseLatency,
    reportedOutputLatency: measured.reportedOutputLatency,
    independentDecoder: metadata,
    errors,
    method:
      'Browser keyboard event audio-clock time to first post-master sample exceeding 0.006 after 65 ms of quiet. Includes instrument attack and dynamics. Virtual audio backend. Excludes USB input and DAC/speaker delay. Cold navigation is an automated task, not a human usability score.',
    observations: ms.map((delayMs, i) => ({
      inputSeconds: measured.keys[i],
      onsetFrame: measured.frames[i],
      delayMs,
    })),
  };
  assert.deepEqual(errors, []);
  await writeFile(join(folder, 'measurements.json'), JSON.stringify(result, null, 2) + '\n');
  console.info(JSON.stringify({ ...result, observations: undefined }, null, 2));
} finally {
  await native.close();
}
