import { MAX_INPUT_CHANNELS } from './inputRouting';
import { InputMonitor, type InputMonitorSettings } from './inputMonitor';
import { registerProductionEffects } from '../audio/trackEffects';

const processorURL = new URL('./take-processor.js', import.meta.url).href;
export type RecordingSource = 'mic' | 'print';
type CaptureHandlers = {
  first: (elapsed: number) => void;
  chunk: (pcm: Float32Array[]) => void;
  finished: (reason: string) => void;
};
export interface InputTap {
  channels: 1 | 2;
  availableChannels: number;
  routingNotice?: string;
  sampleRate: number;
  deviceId?: string;
  sharedPlaybackClock?: boolean;
  label: string;
  monitorNotice?: string;
  monitor: (settings?: InputMonitorSettings) => Promise<void>;
  setMonitorLevel: (value: number) => void;
  record: (
    handlers: CaptureHandlers,
    channelIndices?: readonly number[],
    maxLaneWidth?: number,
    frameBudget?: number,
    prerollFrames?: number,
  ) => void;
  /** End at this absolute input-frame count, even when it lands inside a hardware block. */
  endPunchAt: (frame: number) => void;
  ack: () => void;
  stop: (reason?: string) => void;
  close: () => void;
}
export function takeError(error: unknown) {
  if (error instanceof DOMException)
    switch (error.name) {
      case 'NotAllowedError':
        return 'Microphone access was denied. Allow Microphone for this site in a standalone browser, or use Instrument output.';
      case 'NotFoundError':
        return 'No audio input was found. Connect a microphone or choose another recording source.';
      case 'NotReadableError':
        return 'The input is unavailable. Check the audio interface and close applications using it.';
      case 'OverconstrainedError':
        return 'The selected input is unavailable. Refresh inputs or choose the default device.';
      case 'QuotaExceededError':
        return 'Local audio storage is full. Free browser storage, then retry saving the take.';
    }
  return error instanceof Error ? error.message : String(error);
}
export async function openTakeInput(options: {
  source: RecordingSource;
  playbackContext?: AudioContext;
  deviceId: string;
  signal: AbortSignal;
  getPrintStream?: () => MediaStream | Promise<MediaStream>;
  releasePrintStream?: (stream: MediaStream) => void;
  meter: (peak: number, seconds: number) => void;
  interrupted: (reason: string) => void;
}): Promise<InputTap> {
  const { source, signal } = options;
  if (!window.isSecureContext || !window.AudioContext || !window.AudioWorkletNode)
    throw Error('Recording requires a standalone browser with AudioWorklet on HTTPS or localhost.');
  if (source === 'mic' && !navigator.mediaDevices?.getUserMedia)
    throw Error(
      'This browser cannot access a microphone. Open the app in a standalone browser or import a WAV.',
    );
  if (source === 'print' && !options.getPrintStream)
    throw Error('Instrument output is unavailable.');
  const policies = document as Document & {
    permissionsPolicy?: { allowsFeature(feature: string): boolean };
    featurePolicy?: { allowsFeature(feature: string): boolean };
  };
  const policy = policies.permissionsPolicy ?? policies.featurePolicy;
  if (source === 'mic' && policy && !policy.allowsFeature('microphone'))
    throw Error(
      'This page’s permissions policy blocks microphone input. Open CHROMAFORGE in a standalone tab, or allow microphone access in the embedding page.',
    );
  signal.throwIfAborted();
  const ctx = options.playbackContext ?? new AudioContext({ latencyHint: 'interactive' });
  let stream: MediaStream | undefined,
    node: AudioWorkletNode | undefined,
    input: MediaStreamAudioSourceNode | undefined;
  let closed = false,
    interrupted = '',
    fallback: ReturnType<typeof setTimeout> | undefined,
    starting: ReturnType<typeof setTimeout> | undefined;
  let handlers: CaptureHandlers | null = null;
  let rawWorker: Worker | undefined;
  let captureRate = ctx.sampleRate;
  let monitor: InputMonitor | undefined;
  let monitorEpoch = 0;
  const send = (data: object) => {
    if (rawWorker) rawWorker.postMessage(data);
    else node?.port.postMessage(data);
  };
  function releaseRaw() {
    if (rawWorker) {
      rawWorker.postMessage({ type: 'close' });
      rawWorker.terminate();
      rawWorker = undefined;
    }
  }
  const listeners = new AbortController();
  function release(stream: MediaStream) {
    stream.getTracks().forEach((track) => track.stop());
    if (source === 'print') options.releasePrintStream?.(stream);
  }
  function close() {
    if (closed) return;
    closed = true;
    ++monitorEpoch;
    monitor?.dispose();
    monitor = undefined;
    clearTimeout(fallback);
    clearTimeout(starting);
    signal.removeEventListener('abort', close);
    listeners.abort();
    releaseRaw();
    input?.disconnect();
    if (node) {
      node.onprocessorerror = null;
      node.port.postMessage({ type: 'close' });
      node.disconnect();
      node.port.close();
    }
    if (stream) release(stream);
    if (!options.playbackContext) void ctx.close().catch(() => {});
  }
  function done(reason: string) {
    clearTimeout(starting);
    clearTimeout(fallback);
    const callback = handlers?.finished;
    handlers = null;
    callback?.(reason || interrupted);
  }
  function stop(reason = '') {
    if (!handlers || closed) return;
    if (reason) interrupted = reason;
    send({ type: 'stop', reason });
    // An interrupted rendering thread might never acknowledge a final flush.
    clearTimeout(fallback);
    fallback = setTimeout(
      () => done(interrupted || 'Input stopped responding. Complete audio blocks were retained.'),
      1200,
    );
  }
  function interrupt(reason: string) {
    if (closed) return;
    if (handlers) stop(reason);
    else {
      close();
      options.interrupted(reason);
    }
  }
  signal.addEventListener('abort', close, { once: true });
  try {
    const opening =
      source === 'mic'
        ? navigator.mediaDevices.getUserMedia({
            video: false,
            audio: {
              deviceId: options.deviceId ? { exact: options.deviceId } : undefined,
              channelCount: { ideal: MAX_INPUT_CHANNELS },
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
          })
        : Promise.resolve(options.getPrintStream!());
    const acquire = opening.then((s) => {
      if (closed || signal.aborted) {
        release(s);
        throw new DOMException('Input opening cancelled.', 'AbortError');
      }
      stream = s;
      return s;
    });
    const [s] = await Promise.all([
      acquire,
      ctx.resume(),
      ctx.audioWorklet.addModule(processorURL),
    ]);
    signal.throwIfAborted();
    const track = s.getAudioTracks()[0];
    if (!track || track.readyState !== 'live')
      throw Error('The input stopped before it could be armed.');
    const actual = track.getSettings();
    if (options.playbackContext && (actual.deviceId !== options.deviceId ||
        actual.echoCancellation || actual.noiseSuppression || actual.autoGainControl)) {
      throw Error('The named raw input used for calibration is unavailable. Restore the same device and settings or clear the measured delay checkbox.');
    }
    const settings = actual.channelCount;
    const negotiated = Number.isInteger(settings) && settings! > 0 ? settings! : MAX_INPUT_CHANNELS;
    let observed = 0,
      observedRate = 0,
      ready: (() => void) | undefined;
    const probeAborted = () => ready?.();
    async function measure(connect: () => void) {
      const promise = new Promise<void>((resolve) => {
        ready = resolve;
      });
      const timeout = setTimeout(probeAborted, 1800);
      signal.addEventListener('abort', probeAborted, { once: true });
      try {
        connect();
        await promise;
      } finally {
        clearTimeout(timeout);
        signal.removeEventListener('abort', probeAborted);
        ready = undefined;
      }
      signal.throwIfAborted();
      if (closed) throw Error('Input closed before its channels could be checked.');
    }
    const onPacket = ({ data }: MessageEvent) => {
      if (closed) return;
      if (data.type === 'channels') {
        observed = data.count;
        observedRate = data.rate || ctx.sampleRate;
        ready?.();
      }
      if (data.type === 'meter') options.meter(data.peak, data.frames / captureRate);
      if (data.type === 'first') {
        clearTimeout(starting);
        const delay =
          data.absolute === undefined
            ? ctx.currentTime - data.at
            : (performance.timeOrigin + performance.now() - data.absolute) / 1000;
        handlers?.first(Math.max(0, delay));
      }
      if (data.type === 'chunk') handlers?.chunk(data.pcm);
      if (data.type === 'finished') done(data.reason);
      if (data.type === 'ended') {
        if (ready) ready();
        else interrupt('The input disconnected. Captured audio was retained.');
      }
    };
    const globals = window as typeof window & {
      MediaStreamTrackProcessor?: new (options: {
        track: MediaStreamTrack;
        maxBufferSize?: number;
      }) => { readable: ReadableStream };
    };
    if (
      source === 'mic' && !options.playbackContext &&
      negotiated > 2 &&
      globals.MediaStreamTrackProcessor &&
      typeof Worker === 'function'
    ) {
      try {
        const processor = new globals.MediaStreamTrackProcessor({ track, maxBufferSize: 64 });
        const worker = new Worker(new URL('./channelCapture.worker.ts', import.meta.url), {
          type: 'module',
        });
        rawWorker = worker;
        worker.onmessage = onPacket;
        worker.onerror = () => {
          if (ready) ready();
          else interrupt('Direct multichannel input was interrupted.');
        };
        try {
          await measure(() =>
            worker.postMessage({ type: 'open', stream: processor.readable }, [processor.readable]),
          );
        } catch (error) {
          if (!processor.readable.locked) void processor.readable.cancel().catch(() => {});
          throw error;
        }
        if (!observed) releaseRaw();
      } catch (error) {
        releaseRaw();
        signal.throwIfAborted();
        observed = 0;
      }
    }
    if (!rawWorker) {
      node = new AudioWorkletNode(ctx, 'chromaforge-timeline-input', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCountMode: 'max',
        channelInterpretation: 'discrete',
        processorOptions: { channels: 1 },
      });
      input = ctx.createMediaStreamSource(s);
      node.port.onmessage = onPacket;
      node.onprocessorerror = () => {
        if (ready) ready();
        else interrupt('The recorder was interrupted. Complete audio blocks were retained.');
      };
      await measure(() => {
        input!.connect(node!);
        node!.connect(ctx.destination);
      });
    }
    if (track.readyState !== 'live')
      throw Error('The input disconnected before it could be armed.');
    if (!observed)
      throw Error('No audio channel data arrived. Reconnect the input or choose another device.');
    captureRate = observedRate;
    const availableChannels = Math.max(1, Math.min(MAX_INPUT_CHANNELS, observed, negotiated));
    const channels: 1 | 2 = availableChannels > 1 ? 2 : 1;
    const unverifiedMix =
      source === 'mic' &&
      ((settings && Math.min(settings, MAX_INPUT_CHANNELS) > observed) ||
        (!rawWorker && !settings && observed > 1));
    const routingNotice = unverifiedMix
      ? (settings
          ? 'The device reports ' + settings + ' channels. '
          : 'The device did not report its channel count. ') +
        'This browser supplies a ' +
        (channels === 2 ? 'stereo mix' : 'mono signal') +
        '. Separate device lanes are unavailable.'
      : undefined;
    track.addEventListener(
      'ended',
      () => interrupt('The input disconnected. Captured audio was retained.'),
      { once: true, signal: listeners.signal },
    );
    track.addEventListener(
      'mute',
      () => {
        if (handlers)
          interrupt('The input was interrupted by the device. Captured audio was retained.');
      },
      { signal: listeners.signal },
    );
    if (options.playbackContext) {
      ctx.addEventListener('sinkchange', () => interrupt('The calibrated playback output changed. Complete audio blocks were retained.'), { signal: listeners.signal });
    }
    ctx.addEventListener('statechange', () => {
      if (ctx.state !== 'running')
        interrupt('Audio processing was interrupted. Complete audio blocks were retained.');
    }, { signal: listeners.signal });
    return {
      sharedPlaybackClock: !!options.playbackContext,
      deviceId: actual.deviceId,
      channels,
      availableChannels,
      routingNotice,
      sampleRate: captureRate,
      label: source === 'print' ? 'Instrument output' : track.label || 'Audio input',
      monitorNotice: source !== 'mic' ? 'Instrument output is already audible through the main output.' :
        rawWorker ? 'This browser supplies separate recording channels through a direct capture path. Their identity cannot be verified for Web Audio monitoring; use the interface’s direct monitor.' : undefined,
      async monitor(settings) {
        const epoch = ++monitorEpoch;
        monitor?.dispose();
        monitor = undefined;
        if (!settings) return;
        if (closed || source !== 'mic' || rawWorker || !input)
          throw Error('Live input monitoring is unavailable for this capture route.');
        if (settings.devices?.enabled) await registerProductionEffects(ctx);
        if (closed || epoch !== monitorEpoch || signal.aborted) return;
        monitor = new InputMonitor(ctx, input, availableChannels, settings);
      },
      setMonitorLevel: value => monitor?.setLevel(value),
      record(
        h,
        channelIndices = Array.from({ length: channels }, (_, i) => i),
        maxLaneWidth: number = channels,
        frameBudget = Number.MAX_SAFE_INTEGER,
        prerollFrames = 0,
      ) {
        if (
          !channelIndices.length ||
          channelIndices.length > MAX_INPUT_CHANNELS ||
          channelIndices.some(
            (i) => !Number.isInteger(i) || i < 0 || i >= availableChannels || i >= observed,
          ) ||
          new Set(channelIndices).size !== channelIndices.length
        )
          throw Error(
            'The available input channels changed. Release the input and enable it again.',
          );
        if (maxLaneWidth !== 1 && maxLaneWidth !== 2)
          throw Error('Choose mono or stereo destination tracks.');
        if (closed || handlers) throw Error('The input is no longer ready. Enable it again.');
        interrupted = '';
        handlers = h;
        starting = setTimeout(
          () => stop('The input did not supply audio frames. Choose another input and try again.'),
          5000,
        );
        // Disk writer encodes interleaved 16-bit WAV.
        send({
          type: 'record',
          indices: [...channelIndices],
          maxFrames: Math.min(
            7200 * captureRate,
            prerollFrames + Math.min(Math.max(1, frameBudget), Math.floor((512 * 1024 * 1024 - 44) / (maxLaneWidth * 2))),
          ),
        });
      },
      endPunchAt: (frame) => {
        if (!closed && handlers) send({ type: 'punch-end', frame });
      },
      ack: () => {
        if (!closed) send({ type: 'ack' });
      },
      stop,
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
