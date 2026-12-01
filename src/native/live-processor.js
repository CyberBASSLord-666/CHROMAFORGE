// Clocked in the AudioWorklet: browser scheduling and network response arrival never set a note's play time.
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const u7 = (v) => Math.round(clamp(v, 0, 1) * 127);
const wheel = (v) => {
  const n = Math.round(8192 + clamp(v, -1, 1) * (v < 0 ? 8192 : 8191));
  return [n & 127, n >> 7];
};

export class LiveMidi {
  constructor(mpe) {
    this.mpe = mpe;
    this.voices = new Map();
    this.zoneReady = false;
    this.channels = new Set();
    this.pedals = new Set();
  }
  range(ch, range) {
    return [
      [176 + ch, 101, 0],
      [176 + ch, 100, 0],
      [176 + ch, 6, range],
      [176 + ch, 38, 0],
      [176 + ch, 101, 127],
      [176 + ch, 100, 127],
    ];
  }
  event(e) {
    const source = e.source || '';
    const key = JSON.stringify([source, e.id]);
    const msg = [];
    if (e.type === 'panic' || e.type === 'clearSource') {
      const touched = new Set();
      const removed = [];
      for (const [id, v] of this.voices)
        if (e.type === 'panic' || v.source === source) {
          removed.push(v);
          touched.add(v.ch);
          this.voices.delete(id);
        }
      for (const voice of removed)
        if (
          !Array.from(this.voices.values()).some(
            (v) => !v.released && v.ch === voice.ch && v.note === voice.note,
          )
        )
          msg.push([128 + voice.ch, voice.note, 0]);
      const hadPedal = this.pedals.has(source);
      if (e.type === 'panic' || hadPedal) touched.add(0);
      if (e.type === 'panic') {
        for (const ch of this.channels) touched.add(ch);
        this.pedals.clear();
      } else {
        this.pedals.delete(source);
        if (hadPedal && !this.pedals.size) msg.push([176, 64, 0]);
      }
      for (const ch of touched) {
        // In standard mode other sources can share channel one. Do not kill their held notes.
        if (e.type === 'panic' || !Array.from(this.voices.values()).some((v) => v.ch === ch))
          msg.push([176 + ch, 64, 0], [176 + ch, 120, 0]);
      }
      return msg;
    }
    if (e.type === 'noteOn') {
      let ch = 0;
      if (!this.mpe && this.voices.size >= 256) {
        const [oldKey, old] = this.voices.entries().next().value;
        msg.push([128 + old.ch, old.note, 0]);
        this.voices.delete(oldKey);
      }
      if (this.mpe) {
        if (!this.zoneReady) {
          msg.push([176, 101, 0], [176, 100, 6], [176, 6, 15], [176, 101, 127], [176, 100, 127]);
          this.zoneReady = true;
        }
        ch = Array.from({ length: 15 }, (_, i) => i + 1).find(
          (c) => !Array.from(this.voices.values()).some((v) => v.ch === c),
        );
        if (ch === undefined) {
          const [oldKey, old] = this.voices.entries().next().value;
          ch = old.ch;
          msg.push([176 + ch, 120, 0]);
          this.voices.delete(oldKey);
        }
        if (!this.channels.has(ch)) msg.push(...this.range(ch, 96));
        msg.push([224 + ch, 0, 64], [208 + ch, 0], [176 + ch, 74, 64]);
      }
      // MIDI 1.0 identifies a voice by channel/key. End the prior attack before retriggering a shared key.
      if (
        !this.mpe &&
        Array.from(this.voices.values()).some((v) => !v.released && v.note === e.note)
      )
        msg.push([128, e.note, 0]);
      this.channels.add(ch);
      this.voices.set(key, { ch, source, note: e.note, released: false });
      msg.push([144 + ch, e.note, Math.max(1, u7(e.velocity))]);
      return msg;
    }
    if (e.type === 'noteOff') {
      const v = this.voices.get(key);
      if (v) {
        if (this.pedals.has(source)) v.released = true;
        else this.voices.delete(key);
        if (
          this.mpe ||
          !Array.from(this.voices.values()).some((x) => x !== v && !x.released && x.note === v.note)
        )
          msg.push([128 + v.ch, v.note, 0]);
      }
      return msg;
    }
    if (e.type === 'noteExpression' || e.type === 'zoneExpression') {
      const ch = e.type === 'zoneExpression' ? 0 : this.voices.get(key)?.ch;
      if (!this.mpe || ch === undefined) return [];
      if (e.dimension === 'pitch') {
        if (ch === 0 && !this.channels.has(0)) {
          msg.push(...this.range(0, 96));
          this.channels.add(0);
        }
        msg.push([224 + ch, ...wheel(e.value / 96)]);
      } else
        msg.push(e.dimension === 'slide' ? [176 + ch, 74, u7(e.value)] : [208 + ch, u7(e.value)]);
      return msg;
    }
    if (e.type === 'sustain') {
      if (e.value >= 0.5) this.pedals.add(source);
      else {
        this.pedals.delete(source);
        for (const [id, v] of this.voices)
          if (v.source === source && v.released) this.voices.delete(id);
      }
      return [[176, 64, this.pedals.size ? 127 : 0]];
    }
    if (e.type === 'mod') return [[176, 1, u7(e.value)]];
    if (e.type === 'pressure')
      return [e.note === undefined ? [208, u7(e.value)] : [160, e.note, u7(e.value)]];
    if (e.type === 'bend') return [[224, ...wheel(e.value)]];
    return [];
  }
}

// The same block kernel runs in the browser and in deterministic alignment tests.
export class LiveBlocks {
  constructor(opts, post) {
    this.frames = opts.frames;
    this.lead = opts.lead;
    this.instrument = opts.instrument;
    this.delay = this.frames * this.lead + opts.latency;
    this.post = post;
    this.sequence = 0;
    this.offset = 0;
    this.cursor = 0;
    this.underruns = 0;
    this.missing = 0;
    this.bypass = false;
    this.returned = new Map();
    this.events = [];
    this.midi = new LiveMidi(opts.mpe);
    this.dry = [new Float32Array(this.delay + 1), new Float32Array(this.delay + 1)];
    this.backing = opts.split
      ? [new Float32Array(this.delay + 1), new Float32Array(this.delay + 1)]
      : null;
    this.input = new Float32Array(this.frames * 2);
    this.wet = null;
    this.mix = 1;
  }
  receive(m) {
    if (m.type === 'audio') {
      if (
        m.sequence >= this.sequence - this.lead + (this.offset ? 1 : 0) &&
        m.sequence < this.sequence
      )
        this.returned.set(m.sequence, new Float32Array(m.pcm));
    } else if (m.type === 'bypass') this.bypass = m.value;
    else if (m.type === 'event' && this.instrument) {
      if (m.event.type === 'panic') this.events = [];
      if (m.event.type === 'clearSource')
        this.events = this.events.filter(
          (item) => item.event.source !== m.event.source || item.at < m.at,
        );
      if (this.events.length >= 2048) {
        this.post({ type: 'failure' });
        return;
      }
      this.events.push(m);
      if (this.events.length > 1 && this.events.at(-2).at > m.at)
        this.events.sort((a, b) => a.at - b.at);
    }
  }
  send(frame) {
    const n = this.frames;
    const messages = [];
    while (this.events.length && this.events[0].at < frame + n) {
      const event = this.events.shift();
      const offset = clamp(event.at - frame, 0, n - 1);
      for (const bytes of this.midi.event(event.event)) messages.push([offset, ...bytes]);
      if (messages.length > 512) {
        this.post({ type: 'failure' });
        return;
      }
    }
    const size = 6 + messages.length * 5;
    const packet = new ArrayBuffer(size + (this.instrument ? 0 : this.input.byteLength));
    const view = new DataView(packet);
    view.setUint32(0, this.sequence, true);
    view.setUint16(4, messages.length, true);
    let offset = 6;
    for (const [f, status, a, b = 0] of messages) {
      view.setUint16(offset, f, true);
      view.setUint8(offset + 2, status);
      view.setUint8(offset + 3, a);
      view.setUint8(offset + 4, b);
      offset += 5;
    }
    if (!this.instrument) new Uint8Array(packet, size).set(new Uint8Array(this.input.buffer));
    this.post({ type: 'block', sequence: this.sequence, frame, packet, underruns: this.underruns }, [
      packet,
    ]);
  }
  process(input, output, frame, backing = []) {
    for (let i = 0; i < output[0].length; i++) {
      const k = this.offset;
      if (k === 0) {
        const target = this.sequence - this.lead;
        this.wet = this.returned.get(target);
        this.returned.delete(target);
        if (target >= 0 && !this.wet) {
          this.underruns++;
          if (++this.missing === 12) this.post({ type: 'failure' });
        } else this.missing = 0;
      }
      // Equal alignment in bypass, fallback, and active monitoring. Smooth deliberate changes.
      const wanted = this.bypass ? 0 : 1;
      this.mix += clamp(wanted - this.mix, -1 / 128, 1 / 128);
      const ringSize = this.delay + 1,
        write = this.cursor % ringSize,
        read = (write + 1) % ringSize;
      for (let ch = 0; ch < 2; ch++) {
        const value = (input[ch] ?? input[0])?.[i] ?? 0;
        this.dry[ch][write] = value;
        this.input[ch * this.frames + k] = value;
        let alignedBacking = 0;
        if (this.backing) {
          this.backing[ch][write] = (backing[ch] ?? backing[0])?.[i] ?? 0;
          alignedBacking = this.backing[ch][read];
        }
        const dry = this.dry[ch][read];
        const wet = this.wet?.[ch * this.frames + k];
        output[ch][i] =
          alignedBacking +
          (this.instrument
            ? dry + (wet ?? 0) * this.mix
            : wet === undefined
              ? dry
              : dry + (wet - dry) * this.mix);
      }
      this.cursor++;
      this.offset++;
      if (this.offset === this.frames) {
        this.send(frame + i + 1 - this.frames);
        this.offset = 0;
        this.sequence++;
      }
    }
  }
}
if (typeof registerProcessor === 'function') {
  class NativeReturn extends AudioWorkletProcessor {
    constructor(options) {
      super();
      this.active = true;
      this.armed = false;
      this.blocks = new LiveBlocks(options.processorOptions, (m, t) =>
        this.bridge?.postMessage(m, t ?? []),
      );
      this.port.onmessage = ({ data }) => {
        if (data.type === 'bridge') {
          this.bridge = data.port;
          this.bridge.onmessage = ({ data }) => this.blocks.receive(data);
        } else if (data.type === 'arm') {
          this.armed = true;
        } else if (data.type === 'stop') {
          this.active = false;
          this.bridge?.close();
        } else this.blocks.receive(data);
      };
    }
    process(inputs, outputs) {
      if (!this.active) return false;
      if (this.bridge && this.armed)
        this.blocks.process(inputs[0], outputs[0], currentFrame, inputs[1]);
      return true;
    }
  }
  registerProcessor('chromaforge-native-return', NativeReturn);
}
