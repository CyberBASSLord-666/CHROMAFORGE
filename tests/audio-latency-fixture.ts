import type { TestContext } from 'node:test';

/** Deterministic calibration dependency for Node-only scheduler and lifecycle
 * tests. This does not model native DSP or establish measured browser latency;
 * the OfflineAudioContext browser fixtures cover those separately. */
export function installLatencyCalibration(t: TestContext) {
  class Node {
    ratio = { value: 0 };
    threshold = { value: 0 };
    knee = { value: 0 };
    connect(node: Node) { return node; }
    start() {}
  }
  class CalibrationContext {
    destination = new Node();
    constructor(private channels: number, private frames: number, readonly sampleRate: number) {}
    createBuffer(channels: number, frames: number) {
      const pcm = Array.from({ length: channels }, () => new Float32Array(frames));
      return { getChannelData: (channel: number) => pcm[channel] };
    }
    createBufferSource() { return new Node(); }
    createWaveShaper() { return new Node(); }
    createDynamicsCompressor() { return new Node(); }
    createChannelMerger() { return new Node(); }
    async startRendering() {
      const buffer = this.createBuffer(this.channels, this.frames);
      buffer.getChannelData(0)[128 + 192] = 1 / 64;
      buffer.getChannelData(1)[128 + Math.round(this.sampleRate * .006)] = 1 / 64;
      return buffer;
    }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'OfflineAudioContext');
  Object.defineProperty(globalThis, 'OfflineAudioContext', { configurable: true, value: CalibrationContext });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'OfflineAudioContext', original);
    else Reflect.deleteProperty(globalThis, 'OfflineAudioContext');
  });
}
