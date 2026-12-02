import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { beatToSeconds, type TimelineState } from '../src/timeline/model';
import { installSimulatedInput } from './sim-midi-input';

interface VirtualInterface {
  calls: number;
  ctx?: AudioContext;
  master?: AnalyserNode;
  delay?: DelayNode;
  sink: string;
  tracks: MediaStreamTrack[];
}
declare global {
  interface Window {
    calibrationBench: VirtualInterface;
  }
}

// Only the named audio interface, permission prompt and cable are virtual. The
// app's master, limiter, both AudioWorklets, timeline, PCM store and exporter run unchanged.
// A same-clock DelayNode at the device boundary avoids OS-loopback devices and
// the unspecified buffering of a WebRTC peer connection in CI.
async function installInterface(page: Page) {
  await page.addInitScript(() => {
    const input = {
      kind: 'audioinput',
      deviceId: 'cable-input',
      groupId: 'cable',
      label: 'Bench line input',
    };
    const output = {
      kind: 'audiooutput',
      deviceId: 'cable-output',
      groupId: 'cable',
      label: 'Bench stereo output',
    };
    const bench: VirtualInterface = { calls: 0, sink: '', tracks: [] };
    window.calibrationBench = bench;
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (
      this: AudioNode,
      ...args: [AudioNode | AudioParam, number?, number?]
    ) {
      if (this instanceof AnalyserNode && args[0] === this.context.destination) bench.master = this;
      return Reflect.apply(connect, this, args);
    } as typeof connect;
    Object.defineProperties(AudioContext.prototype, {
      sinkId: {
        configurable: true,
        get() {
          return bench.sink;
        },
      },
      setSinkId: {
        configurable: true,
        async value(this: AudioContext, id: string) {
          if (id && id !== output.deviceId)
            throw new DOMException('Unknown bench output', 'NotFoundError');
          bench.ctx = this;
          bench.sink = id;
          if (!bench.delay && id) {
            // The named virtual interface has two independent output terminals;
            // the host's headless system-default sink can report zero or mono.
            Object.defineProperties(this.destination, {
              channelCount: { configurable: true, value: 2 },
              maxChannelCount: { configurable: true, value: 2 },
            });
            if (!bench.master || bench.master.context !== this)
              throw Error('Native master meter was not connected');
            const channels = this.createChannelSplitter(2),
              delay = this.createDelay(0.25);
            delay.delayTime.value = 0.096;
            // Right output is physically wired to input 1. Left remains disconnected.
            bench.master.connect(channels);
            channels.connect(delay, 1, 0);
            bench.delay = delay;
          }
          this.dispatchEvent(new Event('sinkchange'));
        },
      },
    });
    const streams = new WeakMap<MediaStream, DelayNode>();
    const nativeInput = AudioContext.prototype.createMediaStreamSource;
    AudioContext.prototype.createMediaStreamSource = function (stream: MediaStream) {
      const cable = streams.get(stream);
      if (!cable) return nativeInput.call(this, stream);
      if (cable.context !== this)
        throw Error('The calibrated input opened on a different playback clock');
      const inputTap = this.createGain();
      cable.connect(inputTap);
      const track = stream.getAudioTracks()[0],
        stop = track.stop.bind(track);
      track.stop = () => {
        cable.disconnect(inputTap);
        stop();
      };
      return inputTap as unknown as MediaStreamAudioSourceNode;
    };
    // WebKit can omit navigator.mediaDevices entirely in a browser with no
    // authorized capture hardware. Provide the whole simulated device boundary.
    const devices = new EventTarget();
    Object.defineProperties(devices, {
      enumerateDevices: { configurable: true, value: async () => [input, output] },
      selectAudioOutput: { configurable: true, value: async () => output },
      getUserMedia: {
        configurable: true,
        value: async (request: MediaStreamConstraints) => {
          const audio = request.audio as MediaTrackConstraints;
          if (
            (audio.deviceId as { exact?: string })?.exact !== input.deviceId ||
            audio.echoCancellation !== false ||
            audio.autoGainControl !== false ||
            audio.noiseSuppression !== false
          )
            throw Error('Expected the named raw interface input');
          if (++bench.calls === 1)
            throw new DOMException(
              'Microphone permission denied by simulated user',
              'NotAllowedError',
            );
          if (!bench.ctx || !bench.delay) throw Error('The named output was not activated');
          // The track carries the device identity and lifecycle. Its samples come
          // from the native cable DelayNode when the application opens this stream.
          // Headless WebKit can run Web Audio without creating OS capture tracks.
          const track = Object.assign(new EventTarget(), {
            kind: 'audio',
            label: input.label,
            readyState: 'live',
            getSettings: () => ({
              deviceId: input.deviceId,
              channelCount: 1,
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            }),
            stop() {
              this.readyState = 'ended';
            },
          }) as unknown as MediaStreamTrack;
          const stream = {
            getAudioTracks: () => [track],
            getTracks: () => [track],
          } as unknown as MediaStream;
          streams.set(stream, bench.delay);
          bench.tracks.push(track);
          return stream;
        },
      },
    });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, get: () => devices });
  });
}

const interval = 0.32,
  pulseLength = 0.027;
function gridWav() {
  const rate = 24000,
    frames = rate * 12,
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
  for (let i = 0; i < frames; i++) {
    const age = (i % Math.round(interval * rate)) / rate;
    if (age < pulseLength) {
      const env = Math.min(1, age / 0.001, (pulseLength - age) / 0.003);
      bytes.writeInt16LE(Math.round(11000 * env * Math.sin(2 * Math.PI * 720 * age)), 44 + i * 2);
    }
  }
  return bytes;
}
async function runAudio(page: Page, seconds: number) {
  const target = await page.evaluate((s) => window.calibrationBench.ctx!.currentTime + s, seconds);
  await page.waitForFunction((at) => window.calibrationBench.ctx!.currentTime >= at, target, {
    polling: 32,
    timeout: 9000,
  });
}

test('a musician retries microphone permission, calibrates a named cable and records an aligned WAV with a simulated MIDI keyboard', async ({
  page,
}, info) => {
  test.setTimeout(75000);
  await installInterface(page);
  await installSimulatedInput(page, 'Bench keyboard');
  await page.goto('./?workspace=legacy');
  // Fail at device installation with its actual inventory instead of waiting for
  // an unavailable <option> for the duration of the run.
  expect(
    await page.evaluate(async () =>
      (await navigator.mediaDevices?.enumerateDevices())?.map((d) => d.deviceId),
    ),
  ).toEqual(['cable-input', 'cable-output']);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Start audio').click();
  await button('Connect MIDI').click();
  await expect(page.getByLabel('Input device')).toHaveValue('test:keyboard');
  await button('Close dialog').click();
  await button('Timeline').click();
  const panel = page.getByRole('region', { name: 'Timeline take recorder' });
  await panel
    .getByLabel('Import timeline audio file')
    .setInputFiles({ name: 'Reference grid.wav', mimeType: 'audio/wav', buffer: gridWav() });
  await expect(panel.locator('.take-status')).toContainText('added at beat 0');
  await panel.getByLabel('Audio input device').selectOption('cable-input');
  await panel.getByText('Calibrate hardware recording delay', { exact: true }).click();
  const calibration = panel.locator('details.cable-calibration'),
    receipt = calibration.getByRole('status');
  await button('Choose or refresh outputs').click();
  await expect(panel.getByLabel('Calibration playback output')).toHaveValue('cable-output');
  await button('Activate playback output').click();
  await expect(receipt).toContainText('Bench stereo output');
  await panel.getByLabel('Physical send output channel').selectOption('1');
  expect(await page.evaluate(() => window.calibrationBench.calls)).toBe(0);
  await button('Measure cable round trip').click();
  await expect(receipt).toContainText('Allow microphone and output access for this site');
  expect(
    await page.evaluate(() => localStorage.getItem('chromaforge.cable-calibration.v1')),
  ).toBeNull();
  // Only the right terminal is cabled. A probe on the left must complete
  // without inventing or saving a measurement, then allow the correct route.
  await panel.getByLabel('Physical send output channel').selectOption('0');
  await button('Measure cable round trip').click();
  await expect(receipt).toContainText('No usable return', { timeout: 12000 });
  expect(
    await page.evaluate(() => localStorage.getItem('chromaforge.cable-calibration.v1')),
  ).toBeNull();
  await panel.getByLabel('Physical send output channel').selectOption('1');
  await button('Measure cable round trip').click();
  await expect(receipt).toContainText('Measured and saved', { timeout: 14000 });
  const reading = await page.evaluate(
    () => JSON.parse(localStorage.getItem('chromaforge.cable-calibration.v1')!)[0],
  );
  expect(reading).toMatchObject({
    inputId: 'cable-input',
    outputId: 'cable-output',
    inputChannel: 0,
    outputChannel: 1,
  });
  expect(reading.frames / reading.rate).toBeGreaterThan(0.094);
  expect(reading.frames / reading.rate).toBeLessThan(0.126);
  await expect(
    panel.getByLabel('Use measured delay for overdubs on this device pair'),
  ).toBeChecked();
  expect(
    await page.evaluate(() =>
      window.calibrationBench.tracks.every((t) => t.readyState === 'ended'),
    ),
  ).toBe(true);
  try {
    await button('Enable input').click();
    await expect(panel.locator('.take-status')).toContainText('Input ready');
  } finally {
    // Observe the finished attempt without replacing the original assertion or
    // touching the native module promise, audio clock, or input lifecycle.
    try {
      const opening = await page.evaluate(() => {
        const bench = window.calibrationBench,
          ctx = bench.ctx;
        return {
          capturedAt: performance.now(),
          timeOrigin: performance.timeOrigin,
          context: ctx
            ? {
                state: ctx.state,
                sampleRate: ctx.sampleRate,
                currentTime: ctx.currentTime,
                sinkId: (ctx as AudioContext & { sinkId?: string }).sinkId ?? null,
              }
            : null,
          selectedSink: bench.sink,
          getUserMediaCalls: bench.calls,
          tracks: bench.tracks.map((track) => ({
            kind: track.kind,
            readyState: track.readyState,
          })),
          takeStatus:
            document.querySelector('[aria-label="Timeline take recorder"] .take-status')
              ?.textContent ?? null,
          resources: performance
            .getEntriesByType('resource')
            .filter((entry) => entry.name.includes('take-processor'))
            .map((entry) => entry.toJSON()),
        };
      });
      await info.attach('virtual-interface-input-opening.json', {
        body: JSON.stringify(opening, null, 2),
        contentType: 'application/json',
      });
    } catch (error) {
      // Evidence collection must not hide the original test failure.
      console.warn('Could not attach virtual-interface input opening evidence:', error);
    }
  }
  await button('Play timeline').click();
  await expect(button('Pause timeline')).toBeVisible();
  await runAudio(page, 0.55);
  await button('Record take').click();
  await expect(button('Finish take')).toBeVisible();
  await runAudio(page, 1.56);
  // Let the reference alone establish timing, then also record a live MIDI note.
  await page.evaluate(() => window.chromaforgeTestMidi.message([0x90, 67, 109]));
  await runAudio(page, 0.64);
  await button('Finish take').click();
  await page.evaluate(() => window.chromaforgeTestMidi.message([0x80, 67, 0]));
  await expect(panel.locator('.take-status')).toContainText('added at beat');
  if (await button('Pause timeline').isVisible()) await button('Pause timeline').click();
  await button('Project').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button('Export JSON').click(),
  ]);
  const archive = unzipSync(
    Buffer.from(JSON.parse(await readFile((await download.path())!, 'utf8')).archive, 'base64'),
  );
  const timeline = JSON.parse(Buffer.from(archive['project.json']).toString())
    .timeline as TimelineState;
  const asset = timeline.assets.find((a) => a.name.startsWith('Mic take'))!;
  const take = timeline.tracks.flatMap((t) => t.takes).find((t) => t.assetId === asset.id)!;
  const wav = Buffer.from(archive['audio/' + asset.id + '.wav']);
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
  expect(wav.readUInt16LE(20)).toBe(1);
  expect(wav.readUInt16LE(34)).toBe(16);
  const rate = wav.readUInt32LE(24),
    block = wav.readUInt16LE(32),
    frames = wav.readUInt32LE(40) / block;
  expect(wav.length).toBe(44 + frames * block);
  expect(rate).toBe(reading.rate);
  const start = beatToSeconds(take.startBeat, timeline.tempo);
  expect(start).toBeGreaterThan(0.22);
  const firstChannel = (i: number) => wav.readInt16LE(44 + i * block) / 32768;
  // Detect onsets in the actual stored input waveform and compare their placed
  // song time to the original WAV's click grid. A missing or doubled correction
  // leaves an approximately 100ms residual, well beyond this tolerance.
  let previous = -rate;
  const residuals: number[] = [];
  for (let i = Math.ceil(0.045 * rate); i < Math.min(frames, rate * 1.37); i++) {
    if (Math.abs(firstChannel(i)) < 0.022) continue;
    if (i - previous > rate * 0.09 && i > rate * 0.12) {
      const at = start + i / rate;
      residuals.push(at - Math.round(at / interval) * interval);
    }
    previous = i;
  }
  expect(residuals.length).toBeGreaterThanOrEqual(3);
  for (const residual of residuals) expect(Math.abs(residual)).toBeLessThan(0.014);
  let energy = 0,
    count = 0;
  // The last quarter second contains the live note. Skip the backing clicks.
  for (let i = Math.max(0, frames - Math.round(rate * 0.25)); i < frames; i++) {
    const position = (start + i / rate) % interval;
    if (position > 0.055 && position < interval - 0.025) {
      energy += firstChannel(i) ** 2;
      count++;
    }
  }
  expect(count).toBeGreaterThan(rate * 0.08);
  expect(Math.sqrt(energy / count)).toBeGreaterThan(0.001);
  expect(
    await page.evaluate(() =>
      window.calibrationBench.tracks.every((t) => t.readyState === 'ended'),
    ),
  ).toBe(true);
  await info.attach('virtual-interface-timing.json', {
    body: JSON.stringify({
      sampleRate: rate,
      measuredFrames: reading.frames,
      placementSeconds: start,
      onsetResidualMilliseconds: residuals.map((s) => s * 1000),
      midiGapRms: Math.sqrt(energy / count),
    }),
    contentType: 'application/json',
  });
});
