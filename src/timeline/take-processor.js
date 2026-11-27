// The worklet never writes to its output. Only the input meter and disk writer receive samples.
class TimelineTakeInput extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.channels = processorOptions.channels;
    this.chunkFrames = 16384;
    this.credits = 8;
    this.frames = 0;
    this.meterFrames = 0;
    this.peak = 0;
    this.recording = false;
    this.started = false;
    this.closed = false;
    this.port.onmessage = ({ data }) => {
      if (data.type === 'record') {
        this.recording = true;
        this.started = false;
        this.frames = 0;
        this.position = 0;
        this.pcm = null;
        this.maxFrames = data.maxFrames;
      } else if (data.type === 'ack') this.credits++;
      else if (data.type === 'stop') this.finish(data.reason || '');
      else if (data.type === 'close') this.closed = true;
    };
  }
  flush() {
    if (!this.position) return;
    const pcm =
      this.position === this.chunkFrames
        ? this.pcm
        : this.pcm.map((channel) => channel.slice(0, this.position));
    this.credits--;
    this.port.postMessage(
      { type: 'chunk', pcm },
      pcm.map((channel) => channel.buffer),
    );
    this.position = 0;
    this.pcm = null;
  }
  finish(reason) {
    if (!this.recording) return;
    this.flush();
    this.recording = false;
    this.port.postMessage({ type: 'finished', reason });
  }
  process(inputs, outputs) {
    if (this.closed) return false;
    const input = inputs[0] || [];
    const length = input[0]?.length ?? outputs[0]?.[0]?.length ?? 128;
    for (const channel of input) {
      for (let i = 0; i < channel.length; i++)
        this.peak = Math.max(this.peak, Math.abs(channel[i]));
    }
    this.meterFrames += length;
    if (this.meterFrames >= sampleRate / 10) {
      this.port.postMessage({ type: 'meter', peak: this.peak, frames: this.frames });
      this.meterFrames = 0;
      this.peak = 0;
    }
    if (!this.recording || (!this.started && !input.length)) return true;
    if (!this.started) {
      this.started = true;
      this.port.postMessage({ type: 'first', at: currentTime });
    }
    for (let offset = 0; offset < length; ) {
      if (!this.pcm) {
        if (this.credits <= 0) {
          this.finish('Disk writes could not keep up. The take ends at the last complete block.');
          break;
        }
        this.pcm = Array.from({ length: this.channels }, () => new Float32Array(this.chunkFrames));
      }
      const count = Math.min(
        length - offset,
        this.chunkFrames - this.position,
        this.maxFrames - this.frames,
      );
      for (let c = 0; c < this.channels; c++) {
        // A temporarily absent channel contributes silence at its original position.
        const channel = input[c];
        if (channel) this.pcm[c].set(channel.subarray(offset, offset + count), this.position);
      }
      this.position += count;
      this.frames += count;
      offset += count;
      if (this.position === this.chunkFrames) this.flush();
      if (this.frames >= this.maxFrames) {
        this.finish('The take reached the asset size or duration limit.');
        break;
      }
    }
    return true;
  }
}
registerProcessor('chromaforge-timeline-input', TimelineTakeInput);
