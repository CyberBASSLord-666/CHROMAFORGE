// Encode stereo in bounded blocks while an OfflineAudioContext advances the full
// clock, including the pre-roll needed to reconstruct effects for a selected range.
function pcm16Code(value) {
  return Math.max(-32768, Math.min(32767, Math.round(value * 32768)));
}
function writePcm24(bytes, index, value) {
  const code = Math.max(-8388608, Math.min(8388607, Math.round(value * 8388608)));
  bytes[index] = code;
  bytes[index + 1] = code >> 8;
  bytes[index + 2] = code >> 16;
}
function protectPcm(value) {
  const magnitude = Math.abs(value);
  return magnitude <= 0.9 ? value : Math.sign(value) *
    (0.9 + 0.098 * Math.tanh((magnitude - 0.9) / 0.098));
}
class OfflineWav extends AudioWorkletProcessor {
  constructor({ processorOptions: { frames, format, floating, skipFrames = 0, protect = false } }) {
    super();
    this.remaining = frames;
    this.skip = skipFrames;
    this.format = format ?? (floating ? 'float32' : 'pcm16');
    this.protect = protect;
    this.type =
      this.format === 'pcm24' ? Uint8Array : this.format === 'float32' ? Float32Array : Int16Array;
    this.elementsPerFrame = this.format === 'pcm24' ? 6 : 2;
    this.pcm = this.block(frames - skipFrames);
    this.used = 0;
  }
  block(frames) {
    return new this.type(Math.min(32768, frames) * this.elementsPerFrame);
  }
  process(inputs, outputs) {
    if (this.remaining <= 0) return false;
    const left = inputs[0]?.[0],
      right = inputs[0]?.[1] ?? left;
    const n = Math.min(outputs[0][0].length, this.remaining);
    const first = Math.min(n, this.skip);
    this.skip -= first;
    for (let i = first; i < n; i++) {
      let l = left?.[i] ?? 0,
        r = right?.[i] ?? 0;
      if (this.protect) {
        l = protectPcm(l); r = protectPcm(r);
      }
      if (this.format === 'pcm24') {
        writePcm24(this.pcm, this.used, l);
        writePcm24(this.pcm, this.used + 3, r);
        this.used += 6;
      } else if (this.format === 'float32') {
        this.pcm[this.used++] = l;
        this.pcm[this.used++] = r;
      } else {
        this.pcm[this.used++] = pcm16Code(l);
        this.pcm[this.used++] = pcm16Code(r);
      }
      if (this.used === this.pcm.length) {
        this.port.postMessage(this.pcm.buffer, [this.pcm.buffer]);
        this.used = 0;
        const remaining = this.remaining - i - 1;
        if (remaining) this.pcm = this.block(remaining);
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
