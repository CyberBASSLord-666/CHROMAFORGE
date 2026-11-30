import {
  captureLength,
  measureReturn,
  pulseStarts,
  referenceSignal,
  type Measurement,
} from './measure';

export interface Calibration extends Measurement {
  inputId: string;
  outputId: string;
  inputChannel: number;
  outputChannel: number;
}
const KEY = 'chromaforge.cable-calibration.v1';
const isNamed = (id: unknown) =>
  typeof id === 'string' && id.length > 0 && id !== 'default' && id !== 'communications';
export function matchesRoute(c: Calibration, input: string, output: string, rate: number) {
  return (
    c.inputId === input &&
    c.outputId === output &&
    c.rate === rate &&
    isNamed(input) &&
    isNamed(output)
  );
}
export function readCalibrations(): Calibration[] {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(all)
      ? all
          .filter(
            (c): c is Calibration =>
              c &&
              isNamed(c.inputId) &&
              isNamed(c.outputId) &&
              Number.isInteger(c.rate) &&
              c.rate >= 8000 &&
              c.rate <= 192000 &&
              Number.isInteger(c.frames) &&
              c.frames >= 0 &&
              c.frames <= c.rate * 0.5 &&
              typeof c.confidence === 'number' &&
              c.confidence >= 0.63 &&
              c.confidence <= 1.001 &&
              Number.isInteger(c.spread) &&
              c.spread >= 0 &&
              Number.isInteger(c.inputChannel) &&
              c.inputChannel >= 0 &&
              c.inputChannel < 8 &&
              (c.outputChannel === 0 || c.outputChannel === 1),
          )
          .slice(-32)
      : [];
  } catch {
    return [];
  }
}
export function storeCalibration(c: Calibration) {
  const all = readCalibrations().filter((old) => !matchesRoute(old, c.inputId, c.outputId, c.rate));
  localStorage.setItem(KEY, JSON.stringify([...all, c].slice(-32)));
}
export type RoutedContext = AudioContext & {
  setSinkId?: (id: string) => Promise<void>;
  readonly sinkId?: string | object;
};
export function sink(ctx: RoutedContext) {
  return typeof ctx.sinkId === 'string' ? ctx.sinkId : '';
}
export async function selectOutput(ctx: RoutedContext, id: string) {
  if (!ctx.setSinkId)
    throw Error(
      'Selecting an audio output requires a supported standalone browser on HTTPS or localhost.',
    );
  if (!isNamed(id)) throw Error('Choose the named playback interface output.');
  await ctx.setSinkId(id);
  if (sink(ctx) !== id) throw Error('The selected playback output could not be verified.');
}
export async function measureCable(
  ctx: RoutedContext,
  inputId: string,
  outputId: string,
  inputChannel: number,
  outputChannel: number,
  signal: AbortSignal,
  destination: AudioNode,
): Promise<Calibration> {
  if (!isNamed(inputId)) throw Error('Choose a named audio input before measuring.');
  if (!isNamed(outputId) || sink(ctx) !== outputId)
    throw Error('Activate the named playback output before measuring.');
  signal.throwIfAborted();
  if (destination.context !== ctx)
    throw Error('The selected Timeline playback route is no longer active.');
  if (!navigator.mediaDevices?.getUserMedia)
    throw Error('Microphone access requires a supported standalone browser on HTTPS or localhost.');
  // A zero maximum denotes a fixed layout. Its actual channelCount still applies.
  if (
    ctx.destination.channelCount <= outputChannel ||
    (ctx.destination.maxChannelCount > 0 && ctx.destination.maxChannelCount <= outputChannel)
  )
    throw Error('The playback device did not expose that output channel.');
  const opening = navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: { exact: inputId },
      channelCount: { ideal: 8 },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
  const stream = await new Promise<MediaStream>((resolve, reject) => {
    const abort = () => reject(new DOMException('Calibration cancelled.', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    opening.then(
      (s) => {
        signal.removeEventListener('abort', abort);
        if (signal.aborted) {
          s.getTracks().forEach((t) => t.stop());
          abort();
        } else resolve(s);
      },
      (err) => {
        signal.removeEventListener('abort', abort);
        reject(err);
      },
    );
  });
  let source: MediaStreamAudioSourceNode | undefined,
    splitter: ChannelSplitterNode | undefined,
    node: AudioWorkletNode | undefined;
  try {
    signal.throwIfAborted();
    const track = stream.getAudioTracks()[0];
    if (!track || track.readyState !== 'live')
      throw Error('The input stopped before calibration could start.');
    const settings = track.getSettings();
    if (settings.deviceId !== inputId)
      throw Error('The browser did not confirm the requested input device.');
    if (settings.echoCancellation || settings.noiseSuppression || settings.autoGainControl)
      throw Error(
        'Input processing is active. Disable echo cancellation, noise suppression and automatic gain before calibration.',
      );
    if (settings.channelCount && settings.channelCount <= inputChannel)
      throw Error('The interface did not expose that input channel.');
    await ctx.audioWorklet.addModule(new URL('./probe.js', import.meta.url).href);
    signal.throwIfAborted();
    if (ctx.state !== 'running') throw Error('Audio was suspended. Start audio and retry.');
    const rate = ctx.sampleRate;
    const data = await new Promise<Float32Array>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        track.removeEventListener('ended', disconnect);
        ctx.removeEventListener('sinkchange', disconnect);
      };
      const fail = (err: Error) => {
        cleanup();
        reject(err);
      };
      const cancel = () => fail(new DOMException('Calibration cancelled.', 'AbortError'));
      const disconnect = () => fail(Error('The audio route changed during measurement.'));
      const timer = setTimeout(
        () =>
          fail(
            Error(
              'No complete return arrived. Check that audio is running and the device is connected.',
            ),
          ),
        7000,
      );
      signal.addEventListener('abort', cancel, { once: true });
      track.addEventListener('ended', disconnect, { once: true });
      ctx.addEventListener('sinkchange', disconnect, { once: true });
      try {
        source = ctx.createMediaStreamSource(stream);
        splitter = ctx.createChannelSplitter(8);
        node = new AudioWorkletNode(ctx, 'chromaforge-cable-probe', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          channelCount: 1,
          channelCountMode: 'explicit',
          channelInterpretation: 'discrete',
          processorOptions: {
            signal: referenceSignal(rate),
            frames: captureLength(rate),
            starts: pulseStarts(rate),
            outputChannel,
          },
        });
        node.port.onmessage = (e) => {
          cleanup();
          resolve(e.data.samples);
        };
        node.onprocessorerror = () => fail(Error('Audio processing stopped during calibration.'));
        source.connect(splitter);
        splitter.connect(node, inputChannel, 0);
        node.connect(destination);
      } catch (err) {
        fail(err as Error);
      }
    });
    signal.throwIfAborted();
    if (sink(ctx) !== outputId) throw Error('The playback device changed during measurement.');
    return { ...measureReturn(data, rate), inputId, outputId, inputChannel, outputChannel };
  } finally {
    if (node) {
      node.port.onmessage = null;
      node.onprocessorerror = null;
      node.port.postMessage('close');
      node.port.close();
      node.disconnect();
    }
    splitter?.disconnect();
    source?.disconnect();
    stream.getTracks().forEach((t) => t.stop());
  }
}

/** A hardware round trip advances a mic overdub along the same context clock.
 * Manual compensation remains available for unmeasured routes. */
export function captureOffsetMs(options: {
  source: 'mic' | 'print';
  manual: number;
  measurement?: Calibration;
  deviceId?: string;
  outputId: string;
  rate: number;
  sharedClock: boolean;
}) {
  if (options.source === 'print') return 0;
  const c = options.measurement;
  return options.sharedClock &&
    !!options.deviceId &&
    c &&
    matchesRoute(c, options.deviceId, options.outputId, options.rate)
    ? (c.frames * 1000) / c.rate
    : options.manual;
}
