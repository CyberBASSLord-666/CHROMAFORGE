/** Chromium can expose more input channels through raw AudioData than through a
 * MediaStreamAudioSourceNode. Read the device frames directly, off the UI thread. */
interface DeviceFrame {
  numberOfChannels: number;
  numberOfFrames: number;
  sampleRate: number;
  timestamp: number;
  copyTo(
    destination: Float32Array,
    options: {
      format: 'f32-planar';
      planeIndex: number;
      frameOffset?: number;
      frameCount?: number;
    },
  ): void;
  close(): void;
}
let reader: ReadableStreamDefaultReader<DeviceFrame> | undefined;
let indices: number[] = [];
let buffers: Float32Array[] = [];
let used = 0,
  frames = 0,
  credits = 8,
  maxFrames = 0,
  rate = 0,
  channels = 0,
  startUs = 0,
  lastMeter = 0,
  lateFrames = 0;
let punchEnd = false;
let recording = false,
  closed = false;
let minimumLag = Infinity;
const BLOCK = 16384;
const clock = () => performance.timeOrigin + performance.now();
function post(message: unknown, transfer: Transferable[] = []) {
  self.postMessage(message, { transfer });
}
function flush() {
  if (!used) return;
  const pcm = used === BLOCK ? buffers : buffers.map((b) => b.slice(0, used));
  credits--;
  post(
    { type: 'chunk', pcm },
    pcm.map((b) => b.buffer),
  );
  used = 0;
  buffers = [];
}
function finish(reason = '') {
  if (!recording) return;
  flush();
  recording = false;
  post({ type: 'finished', reason });
}
function consume(frame: DeviceFrame) {
  const count = Math.min(8, frame.numberOfChannels),
    n = frame.numberOfFrames;
  if (!n || !count || !frame.sampleRate) return;
  const now = clock(),
    lag = now - frame.timestamp / 1000;
  if (!recording && (count !== channels || rate !== frame.sampleRate)) {
    rate = frame.sampleRate;
    channels = count;
    post({ type: 'channels', count, rate });
  }
  if (recording && (rate !== frame.sampleRate || indices.some((i) => i >= count))) {
    finish('The input format changed. All tracks end at the last aligned sample.');
    return;
  }
  // Capture timestamps may jitter by an entire hardware callback even when
  // every sample arrives. Keep written frames as the clock; stop on a sustained
  // clock discontinuity rather than truncating every ordinary jittering input.
  if (recording && frames) {
    const expected = startUs + (frames * 1e6) / rate;
    lateFrames = Math.abs(frame.timestamp - expected) > 120000 ? lateFrames + 1 : 0;
    if (lateFrames >= 3) {
      finish('The device capture clock was interrupted. All tracks end at the same sample.');
      return;
    }
  }
  minimumLag = Math.min(minimumLag, lag);
  if (now - lastMeter >= 100) {
    const meterData = new Float32Array(n);
    let peak = 0;
    for (let channel = 0; channel < count; channel++) {
      frame.copyTo(meterData, { format: 'f32-planar', planeIndex: channel });
      for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(meterData[i]));
    }
    post({ type: 'meter', peak, frames });
    lastMeter = now;
  }
  if (!recording) return;
  if (!frames) {
    startUs = frame.timestamp;
    post({ type: 'first', absolute: frame.timestamp / 1000 + minimumLag });
  }
  for (let offset = 0; offset < n; ) {
    if (!used) {
      if (credits <= 0) {
        finish('Disk writes could not keep up. All tracks end at the last aligned block.');
        return;
      }
      buffers = indices.map(() => new Float32Array(BLOCK));
    }
    const length = Math.min(n - offset, BLOCK - used, maxFrames - frames);
    for (let ch = 0; ch < indices.length; ch++)
      frame.copyTo(buffers[ch].subarray(used, used + length), {
        format: 'f32-planar',
        planeIndex: indices[ch],
        frameOffset: offset,
        frameCount: length,
      });
    offset += length;
    frames += length;
    used += length;
    if (used === BLOCK) flush();
    if (frames >= maxFrames) {
      finish(punchEnd ? 'Punch-out reached.' : 'The take reached the available size or duration limit.');
      return;
    }
  }
}
async function read(stream: ReadableStream<DeviceFrame>) {
  reader = stream.getReader();
  try {
    while (!closed) {
      const { done, value } = await reader.read();
      if (done) break;
      try {
        consume(value);
      } finally {
        value.close();
      }
    }
    if (!closed) {
      finish('The input disconnected. Captured audio was retained.');
      post({ type: 'ended' });
    }
  } catch {
    if (!closed) {
      finish('The input stopped supplying usable audio frames.');
      post({ type: 'ended' });
    }
  } finally {
    reader.releaseLock();
  }
}
self.onmessage = ({ data }) => {
  if (data.type === 'open') void read(data.stream);
  if (data.type === 'ack') credits++;
  if (data.type === 'record') {
    indices = data.indices;
    maxFrames = data.maxFrames;
    punchEnd = false;
    credits = 8;
    used = 0;
    frames = 0;
    startUs = 0;
    lateFrames = 0;
    buffers = [];
    recording = true;
  }
  if (data.type === 'punch-end' && recording && data.frame <= maxFrames) {
    punchEnd = true;
    maxFrames = data.frame;
    if (frames >= maxFrames) finish('Punch-out reached.');
  }
  if (data.type === 'stop') finish(data.reason);
  if (data.type === 'close') {
    closed = true;
    void reader?.cancel().catch(() => {});
  }
};
export {};
