// A silent sink. Only mono input frames reach the capture buffer.
class MicCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frames = new Float32Array(Math.floor(sampleRate * 15));
    this.position = 0;
    this.done = false;
    this.port.onmessage = ({ data }) => {
      if (data === 'stop') this.finish();
    };
  }
  finish() {
    if (this.done) return;
    this.done = true;
    const pcm = this.frames.slice(0, this.position);
    this.port.postMessage(pcm, [pcm.buffer]);
    this.frames = null;
  }
  process(inputs) {
    if (this.done) return false;
    const channels = inputs[0];
    if (!channels.length) return true;
    const count = Math.min(
      channels[0].length,
      this.frames.length - this.position,
    );
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (const channel of channels) sum += channel[i];
      this.frames[this.position++] = sum / channels.length;
    }
    if (this.position === this.frames.length) this.finish();
    return !this.done;
  }
}
registerProcessor('chromaforge-mic-capture', MicCapture);
