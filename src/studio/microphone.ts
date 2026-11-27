const worklet = new URL('./mic-processor.js', import.meta.url).href;
const cancelled = () =>
  new DOMException('Microphone take cancelled.', 'AbortError');

export function encodeMicrophoneWav(pcm: Float32Array, rate: number): File {
  if (!pcm.length) throw Error('The take is empty. Record a little longer.');
  const bytes = new ArrayBuffer(44 + pcm.length * 2),
    v = new DataView(bytes);
  const text = (p: number, s: string) =>
    [...s].forEach((c, i) => v.setUint8(p + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  v.setUint32(4, bytes.byteLength - 8, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, 'data');
  v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const f = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(44 + 2 * i, Math.round(f * (f < 0 ? 32768 : 32767)), true);
  }
  return new File(
    [bytes],
    'Mic ' +
      new Date().toISOString().slice(11, 19).replaceAll(':', '-') +
      '.wav',
    { type: 'audio/wav' },
  );
}
function friendlyError(e: unknown) {
  if (!(e instanceof DOMException)) return e;
  if (e.name === 'NotAllowedError')
    return Error(
      'Microphone access was denied. Allow Microphone for this site in your browser, or import an audio file.',
    );
  if (e.name === 'NotFoundError')
    return Error(
      'No microphone was found. Connect an input or import an audio file.',
    );
  if (e.name === 'NotReadableError')
    return Error(
      'The microphone is in use or unavailable. Close other recording apps and try again.',
    );
  return e;
}
/** Called by an explicit record action. Cancelling during the permission dialog
 * also stops any media tracks that arrive after the dialog is dismissed. */
export async function captureMicrophone(
  signal: AbortSignal,
  onRecording: (stop: () => void) => void,
): Promise<File> {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
    throw Error(
      'Microphone capture requires a supported browser on HTTPS or localhost.',
    );
  if (signal.aborted) throw cancelled();
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  let stream: MediaStream | undefined,
    node: AudioWorkletNode | undefined,
    source: MediaStreamAudioSourceNode | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let fail: (reason: unknown) => void = () => {};
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    for (const track of stream?.getTracks() ?? []) track.stop();
    source?.disconnect();
    node?.disconnect();
    node?.port.close();
    void ctx.close().catch(() => {});
  }
  function abort() {
    close();
    fail(cancelled());
  }
  signal.addEventListener('abort', abort, { once: true });
  try {
    // Resume in the user gesture before the permission prompt can consume activation.
    const prepare = Promise.all([
      ctx.resume(),
      ctx.audioWorklet.addModule(worklet),
    ]);
    const getInput = navigator.mediaDevices
      .getUserMedia({
        video: false,
        audio: {
          channelCount: { ideal: 1 },
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      })
      .then((input) => {
        if (closed || signal.aborted) {
          input.getTracks().forEach((t) => t.stop());
          throw cancelled();
        }
        stream = input;
        return input;
      });
    const [, input] = await Promise.all([prepare, getInput]);
    if (signal.aborted) throw cancelled();
    const rate = ctx.sampleRate;
    const pcm = await new Promise<Float32Array<ArrayBuffer>>(
      (resolve, reject) => {
        fail = reject;
        node = new AudioWorkletNode(ctx, 'chromaforge-mic-capture', {
          outputChannelCount: [1],
        });
        node.port.onmessage = ({ data }) => resolve(data);
        node.onprocessorerror = () =>
          reject(Error('Microphone capture stopped unexpectedly.'));
        source = ctx.createMediaStreamSource(input);
        source.connect(node);
        node.connect(ctx.destination);
        const stop = () => node?.port.postMessage('stop');
        for (const t of input.getTracks())
          t.addEventListener('ended', stop, { once: true });
        ctx.onstatechange = () => {
          if (ctx.state !== 'running' && !closed)
            reject(
              Error('Microphone capture was interrupted. Start a new take.'),
            );
        };
        timeout = setTimeout(
          () =>
            reject(
              Error(
                'The microphone stopped supplying audio. Try another input.',
              ),
            ),
          18000,
        );
        onRecording(stop);
      },
    );
    close();
    if (signal.aborted) throw cancelled();
    // High-rate interfaces are downsampled before encoding to keep a complete
    // fifteen-second take inside the portable sample limit.
    if (rate <= 48000) return encodeMicrophoneWav(pcm, rate);
    if (!pcm.length) throw Error('The microphone take is empty.');
    const off = new OfflineAudioContext(
        1,
        Math.max(1, Math.round((pcm.length * 48000) / rate)),
        48000,
      ),
      buf = off.createBuffer(1, pcm.length, rate);
    buf.copyToChannel(pcm, 0);
    const player = off.createBufferSource();
    player.buffer = buf;
    player.connect(off.destination);
    player.start();
    const rendered = await off.startRendering();
    if (signal.aborted) throw cancelled();
    return encodeMicrophoneWav(rendered.getChannelData(0), 48000);
  } catch (e) {
    throw friendlyError(e);
  } finally {
    signal.removeEventListener('abort', abort);
    close();
  }
}
