// Keep the stereo stream and DSP state continuous for the entire render. The
// OfflineAudioContext only allocates a silent mono clock buffer.
class OfflineWav extends AudioWorkletProcessor {
  constructor({ processorOptions: { frames, floating } }) {
    super();
    this.remaining = frames;
    this.floating = floating;
    this.type = floating ? Float32Array : Int16Array;
    this.capacity = 32768;
    this.pcm = new this.type(Math.min(this.capacity, frames) * 2);
    this.used = 0;
  }
  process(inputs, outputs) {
    if (this.remaining <= 0) return false;
    const left = inputs[0]?.[0],
      right = inputs[0]?.[1] ?? left;
    const n = Math.min(outputs[0][0].length, this.remaining);
    for (let i = 0; i < n; i++) {
      const l = left?.[i] ?? 0,
        r = right?.[i] ?? 0;
      if (this.floating) {
        this.pcm[this.used++] = l;
        this.pcm[this.used++] = r;
      } else {
        this.pcm[this.used++] = Math.round(Math.max(-1, Math.min(1, l)) * (l < 0 ? 32768 : 32767));
        this.pcm[this.used++] = Math.round(Math.max(-1, Math.min(1, r)) * (r < 0 ? 32768 : 32767));
      }
      if (this.used === this.pcm.length) {
        this.port.postMessage(this.pcm.buffer, [this.pcm.buffer]);
        this.used = 0;
        const rest = this.remaining - i - 1;
        if (rest) this.pcm = new this.type(Math.min(this.capacity, rest) * 2);
      }
    }
    this.remaining -= n;
    if (!this.remaining) {
      this.port.postMessage('done');
      return false;
    }
    return true;
  }
}
registerProcessor('chromaforge-offline-wav', OfflineWav);
