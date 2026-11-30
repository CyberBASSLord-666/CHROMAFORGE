// Input is captured privately. The output contains only the scheduled reference.
class CableProbe extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { signal, starts, frames, outputChannel } = options.processorOptions;
    this.ref = signal;
    this.starts = starts;
    this.data = new Float32Array(frames);
    this.pos = 0;
    this.channel = outputChannel;
    this.ended = false;
    this.port.onmessage = () => {
      this.ended = true;
    };
  }
  process(inputs, outputs) {
    if (this.ended) return false;
    const input = inputs[0]?.[0],
      out = outputs[0]?.[this.channel];
    if (!out) return true;
    // Engines may omit a channel's buffer while its input is silent. Keep
    // emitting on the render clock, leaving those incoming samples at zero.
    const size = Math.min(out.length, this.data.length - this.pos);
    if (input) this.data.set(input.subarray(0, size), this.pos);
    for (const beat of this.starts) {
      const first = Math.max(0, beat - this.pos),
        end = Math.min(size, beat + this.ref.length - this.pos);
      for (let i = first; i < end; i++) out[i] = this.ref[this.pos + i - beat];
    }
    this.pos += size;
    if (this.pos === this.data.length) {
      this.port.postMessage({ samples: this.data }, [this.data.buffer]);
      this.ended = true;
      return false;
    }
    return true;
  }
}
registerProcessor('chromaforge-cable-probe', CableProbe);
