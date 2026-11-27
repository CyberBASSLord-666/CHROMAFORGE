const processorURL = new URL('./take-processor.js', import.meta.url).href;
export type RecordingSource = 'mic' | 'print';
type CaptureHandlers = {
  first: (elapsed: number) => void;
  chunk: (pcm: Float32Array[]) => void;
  finished: (reason: string) => void;
};
export interface InputTap {
  channels: 1 | 2;
  sampleRate: number;
  label: string;
  record: (handlers: CaptureHandlers) => void;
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
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  let stream: MediaStream | undefined,
    node: AudioWorkletNode | undefined,
    input: MediaStreamAudioSourceNode | undefined;
  let closed = false,
    interrupted = '',
    fallback: ReturnType<typeof setTimeout> | undefined,
    starting: ReturnType<typeof setTimeout> | undefined;
  let handlers: CaptureHandlers | null = null;
  const listeners = new AbortController();
  function release(stream: MediaStream) {
    stream.getTracks().forEach((track) => track.stop());
    if (source === 'print') options.releasePrintStream?.(stream);
  }
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(fallback);
    clearTimeout(starting);
    signal.removeEventListener('abort', close);
    listeners.abort();
    ctx.onstatechange = null;
    input?.disconnect();
    if (node) {
      node.onprocessorerror = null;
      node.port.postMessage({ type: 'close' });
      node.disconnect();
      node.port.close();
    }
    if (stream) release(stream);
    void ctx.close().catch(() => {});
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
    node?.port.postMessage({ type: 'stop', reason });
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
              channelCount: { ideal: 2 },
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
    const channels = source === 'print' || (track.getSettings().channelCount ?? 1) >= 2 ? 2 : 1;
    node = new AudioWorkletNode(ctx, 'chromaforge-timeline-input', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: channels,
      channelCountMode: 'explicit',
      processorOptions: { channels },
    });
    input = ctx.createMediaStreamSource(s);
    node.port.onmessage = ({ data }) => {
      if (closed) return;
      if (data.type === 'meter') options.meter(data.peak, data.frames / ctx.sampleRate);
      if (data.type === 'first') {
        clearTimeout(starting);
        handlers?.first(Math.max(0, ctx.currentTime - data.at));
      }
      if (data.type === 'chunk') handlers?.chunk(data.pcm);
      if (data.type === 'finished') done(data.reason);
    };
    node.onprocessorerror = () =>
      interrupt('The recorder was interrupted. Complete audio blocks were retained.');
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
    ctx.onstatechange = () => {
      if (ctx.state !== 'running')
        interrupt('Audio processing was interrupted. Complete audio blocks were retained.');
    };
    input.connect(node);
    node.connect(ctx.destination);
    return {
      channels,
      sampleRate: ctx.sampleRate,
      label: source === 'print' ? 'Instrument output' : track.label || 'Audio input',
      record(h) {
        if (closed || handlers) throw Error('The input is no longer ready. Enable it again.');
        interrupted = '';
        handlers = h;
        starting = setTimeout(
          () => stop('The input did not supply audio frames. Choose another input and try again.'),
          5000,
        );
        // Disk writer encodes interleaved 16-bit WAV.
        node!.port.postMessage({
          type: 'record',
          maxFrames: Math.min(
            7200 * ctx.sampleRate,
            Math.floor((512 * 1024 * 1024 - 44) / (channels * 2)),
          ),
        });
      },
      ack: () => {
        if (!closed) node?.port.postMessage({ type: 'ack' });
      },
      stop,
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
