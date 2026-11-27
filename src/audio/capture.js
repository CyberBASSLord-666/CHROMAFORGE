// Runs after the complete instrument/effects/limiter mix. Transfer native-rate stereo
// PCM in batches so a busy UI cannot change the recording's time base.
const FRAMES_PER_CHUNK = 4096;

// Each format uses a packed transfer buffer. Chunk allocation stays off the
// per-sample path and the recording cap applies to the bytes actually retained.
function takeBuffer(format) {
  if (format === 'pcm24') return new Uint8Array(FRAMES_PER_CHUNK * 6);
  if (format === 'float32') return new Float32Array(FRAMES_PER_CHUNK * 2);
  return new Int16Array(FRAMES_PER_CHUNK * 2);
}

function write24(buffer, sampleIndex, value) {
  const code = Math.max(-8388608, Math.min(8388607, Math.round(value * 8388608)));
  const byte = sampleIndex * 3;
  buffer[byte] = code;
  buffer[byte + 1] = code >> 8;
  buffer[byte + 2] = code >> 16;
}

class ChromaforgeCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.take = null;
    this.meterFrames = 0;
    this.meterPeak = 0;
    this.meterEnergy = 0;
    this.port.onmessage = ({ data }) => {
      if (data.type === 'start') {
        this.take = {
          id: data.id,
          left: data.maxFrames,
          format: data.format,
          used: 0,
          pcm: takeBuffer(data.format),
        };
      }
      if (data.type === 'stop' && this.take?.id === data.id) this.finish(false);
    };
  }

  sendChunk() {
    const take = this.take;
    if (!take.used) return;
    const elements = take.used * (take.format === 'pcm24' ? 6 : 2);
    const pcm = take.used === FRAMES_PER_CHUNK ? take.pcm : take.pcm.slice(0, elements);
    this.port.postMessage({ type: 'pcm', id: take.id, data: pcm.buffer }, [pcm.buffer]);
    take.used = 0;
    take.pcm = takeBuffer(take.format);
  }

  finish(limit) {
    this.sendChunk();
    this.port.postMessage({ type: 'end', id: this.take.id, limit });
    this.take = null;
  }

  process(inputs) {
    const channels = inputs[0];
    const left = channels[0],
      right = channels[1] || left;
    if (left) {
      for (let i = 0; i < left.length; i++) {
        this.meterPeak = Math.max(this.meterPeak, Math.abs(left[i]), Math.abs(right[i]));
        this.meterEnergy += left[i] * left[i] + right[i] * right[i];
      }
      this.meterFrames += left.length;
      if (this.meterFrames >= sampleRate / 40) {
        this.port.postMessage({
          type: 'meter',
          peak: this.meterPeak,
          rms: Math.sqrt(this.meterEnergy / (2 * this.meterFrames)),
        });
        this.meterEnergy = 0;
        this.meterPeak = 0;
        this.meterFrames = 0;
      }
    }
    const take = this.take;
    if (!take) return true;
    // The final bus is explicitly stereo. Silence still occupies time in a take.
    const count = Math.min(channels?.[0]?.length || 128, take.left);
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < 2; c++) {
        const sample = (channels[c] || channels[0])?.[i] || 0;
        const index = take.used * 2 + c;
        if (take.format === 'pcm24') write24(take.pcm, index, sample);
        else if (take.format === 'float32') take.pcm[index] = sample;
        else take.pcm[index] = Math.max(-32768, Math.min(32767, Math.round(sample * 32768)));
      }
      if (++take.used === FRAMES_PER_CHUNK) this.sendChunk();
    }
    take.left -= count;
    if (take.left <= 0) this.finish(true);
    return true;
  }
}

registerProcessor('chromaforge-capture', ChromaforgeCapture);
