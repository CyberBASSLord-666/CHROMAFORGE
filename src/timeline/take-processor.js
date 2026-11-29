// The worklet never writes to its output. Only the input meter and disk writer receive samples.
class TimelineTakeInput extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.channels = processorOptions.channels;
    this.indices = Array.from({ length: this.channels }, (_, index) => index);
    this.probeCount = 0;
    this.probeQuanta = 0;
    this.reportedCount = 0;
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
        this.punchEnd = false;
        this.maxFrames = data.maxFrames;
        if (data.indices) this.indices = data.indices;
        this.channels = this.indices.length;
      } else if (data.type === 'punch-end' && this.recording && data.frame <= this.maxFrames) {
        this.punchEnd = true;
        this.maxFrames = data.frame;
        if (this.frames >= this.maxFrames) this.finish('Punch-out reached.');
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
    // Read the unmodified input bus. Requiring several real render quanta avoids
    // exposing an initial placeholder width while the MediaStream source connects.
    if (input.length && !this.recording) {
      const width = Math.min(8, input.length);
      if (this.probeCount !== width) {
        this.probeCount = width;
        this.probeQuanta = 0;
      }
      if (this.probeQuanta < 3) this.probeQuanta++;
      if (this.probeQuanta === 3 && this.reportedCount !== width) {
        this.reportedCount = width;
        this.port.postMessage({ type: 'channels', count: width });
      }
    }
    if (this.recording && input.length && this.indices.some((index) => index >= input.length)) {
      this.finish('The device channel layout changed. All lanes end at the last aligned sample.');
      return true;
    }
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
        const channel = input[this.indices[c]];
        if (channel) this.pcm[c].set(channel.subarray(offset, offset + count), this.position);
      }
      this.position += count;
      this.frames += count;
      offset += count;
      if (this.position === this.chunkFrames) this.flush();
      if (this.frames >= this.maxFrames) {
        this.finish(this.punchEnd ? 'Punch-out reached.' : 'The take reached the asset size or duration limit.');
        break;
      }
    }
    return true;
  }
}
registerProcessor('chromaforge-timeline-input', TimelineTakeInput);
