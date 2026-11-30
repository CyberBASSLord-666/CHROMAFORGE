import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import {
  captureLength,
  pulseStarts,
  referenceSignal,
  measureReturn,
} from '../src/timeline/calibration/measure';
import {
  captureOffsetMs,
  matchesRoute,
  measureCable,
  selectOutput,
  type RoutedContext,
  readCalibrations,
  storeCalibration,
  type Calibration,
} from '../src/timeline/calibration/route';
import { takeStartBeat } from '../src/timeline/takeQueue';
function recording(rate: number, lags: number[], level: number, noise = 0, echo = 0) {
  const pcm = new Float32Array(captureLength(rate)),
    ref = referenceSignal(rate);
  let seed = 7923;
  for (let i = 0; i < pcm.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pcm[i] = (seed / 2147483648 - 1) * noise;
  }
  for (const [n, start] of pulseStarts(rate).entries()) {
    for (let i = 0; i < ref.length; i++) {
      pcm[start + lags[n] + i] += level * ref[i];
      if (echo) pcm[start + lags[n] + i + Math.round(rate * 0.012)] += level * ref[i] * echo;
    }
  }
  return pcm;
}
test('independently delayed three-pulse recordings recover the sample lag at different rates, polarity and modest background noise', () => {
  for (const [rate, lag, level] of [
    [44100, 713, 0.33],
    [48000, 1037, -0.67],
    [96000, 0, 0.7],
    [48000, 23400, 0.32],
  ]) {
    const actual = measureReturn(recording(rate, [lag, lag + 2, lag], level, 0.0006), rate);
    assert.equal(actual.frames, lag);
    assert.equal(actual.spread, 2);
    assert.ok(actual.confidence > 0.98);
    assert.ok(referenceSignal(rate).every((x) => Math.abs(x) <= 0.0316));
  }
});
test('unplugged, noisy, clipped, inconsistent, dual-path and incomplete captures fail instead of storing false compensation', () => {
  const rate = 48000,
    lag = 513;
  assert.throws(
    () => measureReturn(new Float32Array(captureLength(rate)), rate),
    /No usable return/,
  );
  assert.throws(
    () => measureReturn(recording(rate, [lag, lag, lag], 0, 0.02), rate),
    /could not be identified/,
  );
  const clipped = recording(rate, [lag, lag, lag], 0.7);
  clipped[100] = 1;
  assert.throws(() => measureReturn(clipped, rate), /clipped/);
  assert.throws(
    () => measureReturn(recording(rate, [lag, lag + 400, lag], 0.5), rate),
    /timing changed/,
  );
  assert.throws(
    () => measureReturn(recording(rate, [lag, lag, lag], 0.4, 0, 0.99), rate),
    /Two strong/,
  );
  assert.throws(() => measureReturn(new Float32Array(15), rate), /before all three/);
});
test('saved route correction advances only matching live mic overdubs and uses the musical clock for placement', () => {
  const c: Calibration = {
    frames: 480,
    rate: 48000,
    spread: 1,
    confidence: 0.98,
    inputId: 'line-in',
    outputId: 'line-out',
    inputChannel: 0,
    outputChannel: 1,
  };
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    },
    configurable: true,
  });
  try {
    storeCalibration(c);
    storeCalibration({ ...c, frames: 500 });
    storeCalibration(c);
    assert.deepEqual(readCalibrations(), [c]);
    const selected = {
      source: 'mic' as const,
      manual: 0,
      measurement: c,
      deviceId: 'line-in',
      outputId: 'line-out',
      rate: 48000,
      sharedClock: true,
    };
    const advance = captureOffsetMs(selected);
    assert.equal(advance, 10);
    assert.equal(takeStartBeat(8, 120, true, 0, advance), 7.98);
    assert.equal(takeStartBeat(8, 120, false, 0, advance), 8);
    assert.equal(captureOffsetMs({ ...selected, source: 'print' }), 0);
    assert.equal(captureOffsetMs({ ...selected, outputId: 'different', manual: 4 }), 4);
    assert.equal(captureOffsetMs({ ...selected, rate: 44100 }), 0);
    assert.equal(captureOffsetMs({ ...selected, deviceId: 'different' }), 0);
    assert.equal(captureOffsetMs({ ...selected, sharedClock: false }), 0);
    assert.equal(matchesRoute(c, 'line-in', '', 48000), false);
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('the shipped probe emits exactly three bounded bursts on the chosen wire, isolates the input and measures its delayed return', async () => {
  const rate = 48000,
    lag = 1437,
    frames = captureLength(rate),
    starts = pulseStarts(rate),
    ref = referenceSignal(rate);
  const source = await readFile(
    new URL('../src/timeline/calibration/probe.js', import.meta.url),
    'utf8',
  );
  type Probe = {
    port: { onmessage: () => void };
    process: (i: Float32Array[][], o: Float32Array[][]) => boolean;
  };
  type Constructor = new (options: { processorOptions: object }) => Probe;
  let Probe: Constructor | undefined, captured: Float32Array | undefined;
  runInNewContext(source, {
    AudioWorkletProcessor: class {
      port = {
        postMessage: (msg: { samples: Float32Array }) => {
          captured = msg.samples;
        },
      };
    },
    registerProcessor: (name: string, ctor: Constructor) => {
      assert.equal(name, 'chromaforge-cable-probe');
      Probe = ctor;
    },
  });
  if (!Probe) throw Error('Probe worklet was not registered');
  const options = { processorOptions: { signal: ref, frames, starts, outputChannel: 1 } };
  const worklet = new Probe(options),
    wire = new Float32Array(frames + 128),
    reference = new Float32Array(frames + 128);
  for (const start of starts) reference.set(ref, start);
  for (let pos = 0; pos < frames; pos += 128) {
    const returns = new Float32Array(128),
      left = new Float32Array(128),
      right = new Float32Array(128);
    for (let j = 0; j < 128; j++)
      returns[j] = 0.0021 + (pos + j >= lag ? wire[pos + j - lag] * 0.42 : 0);
    const running = worklet.process([[returns]], [[left, right]]);
    assert.ok(left.every((x) => x === 0));
    wire.set(right, pos);
    assert.equal(running, pos + 128 < frames);
  }
  assert.deepEqual(wire, reference);
  if (!captured) throw Error('Probe did not send its captured PCM');
  assert.equal(measureReturn(captured, rate).frames, lag);
  const unplugged = new Probe(options);
  const openWire = new Float32Array(reference.length);
  for (let pos = 0; pos < frames; pos += 128) {
    const right = new Float32Array(128);
    assert.equal(unplugged.process([[]], [[new Float32Array(128), right]]), pos + 128 < frames);
    openWire.set(right, pos);
  }
  assert.deepEqual(openWire, reference);
  assert.throws(() => measureReturn(captured!, rate), /No usable return/);
  const stopped = new Probe(options);
  stopped.port.onmessage();
  const silent = new Float32Array(128);
  assert.equal(stopped.process([[new Float32Array(128).fill(0.7)]], [[silent, silent]]), false);
  assert.ok(silent.every((x) => x === 0));
});

test('an unverified sink, unavailable output channel or late microphone permission cannot arm the probe', async () => {
  const ctx = {
    sinkId: 'interface',
    destination: { channelCount: 2, maxChannelCount: 2 },
    setSinkId: async () => {},
  } as unknown as RoutedContext;
  const destination = { context: ctx } as unknown as AudioNode;
  await assert.rejects(selectOutput(ctx, 'default'), /named playback/);
  await assert.rejects(selectOutput(ctx, 'other'), /could not be verified/);
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let attempts = 0,
    stopped = 0,
    grant: (s: MediaStream) => void = () => {};
  const track = {
    stop() {
      stopped++;
    },
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: () => {
          attempts++;
          return new Promise<MediaStream>((resolve) => {
            grant = resolve;
          });
        },
      },
    },
  });
  try {
    const ac = new AbortController();
    await assert.rejects(
      measureCable(ctx, 'default', 'interface', 0, 0, ac.signal, destination),
      /named audio input/,
    );
    await assert.rejects(
      measureCable(ctx, 'line-in', 'interface', 0, 2, ac.signal, destination),
      /expose that output channel/,
    );
    assert.equal(attempts, 0);
    // Web Audio uses maxChannelCount = 0 for fixed destinations. A fixed
    // stereo sink can still send the right channel when channelCount is two.
    Object.defineProperty(ctx.destination, 'maxChannelCount', { value: 0 });
    const waiting = measureCable(ctx, 'line-in', 'interface', 0, 1, ac.signal, destination);
    assert.equal(attempts, 1);
    ac.abort();
    await assert.rejects(waiting, /cancelled/);
    grant({ getTracks: () => [track] } as unknown as MediaStream);
    await Promise.resolve();
    assert.equal(stopped, 1);
  } finally {
    if (prior) Object.defineProperty(globalThis, 'navigator', prior);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});
