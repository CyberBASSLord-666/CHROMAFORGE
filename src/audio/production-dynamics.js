/** Stereo-linked feed-forward dynamics. These processors deliberately add no
 * lookahead: parallel chains keep phase, but the first transient can pass while
 * the attack closes. No allocation or message traffic occurs in process(). */
export function compressorReduction(level, threshold, ratio, knee) {
  const above = level - threshold;
  if (knee > 0 && above > -knee / 2 && above < knee / 2)
    return (1 / ratio - 1) * (above + knee / 2) ** 2 / (2 * knee);
  return above > 0 ? (1 / ratio - 1) * above : 0;
}

export class CompressorState {
  constructor(rate) { this.rate = rate; this.reduction = 0; }
  sample(left, right, threshold, ratio, knee, attack, release, makeup) {
    const peak = Math.max(Math.abs(left), Math.abs(right), 1e-12);
    const desired = compressorReduction(20 * Math.log10(peak), threshold, ratio, knee);
    const time = desired < this.reduction ? attack : release;
    const coefficient = Math.exp(-1000 / (Math.max(0.1, time) * this.rate));
    this.reduction = desired + coefficient * (this.reduction - desired);
    if (Math.abs(this.reduction) < 1e-12) this.reduction = 0;
    return 10 ** ((this.reduction + makeup) / 20);
  }
}

export class GateState {
  constructor(rate) {
    this.rate = rate; this.open = false; this.remaining = 0; this.level = 0; this.gain = 0;
    this.detectorRelease = Math.exp(-1 / (0.01 * rate));
  }
  sample(left, right, threshold, hysteresis, attack, hold, release, range) {
    this.level = Math.max(Math.abs(left), Math.abs(right), this.level * this.detectorRelease);
    if (this.level < 1e-20) this.level = 0;
    const openLevel = 10 ** (threshold / 20), closeLevel = openLevel * 10 ** (-hysteresis / 20);
    if (this.level >= openLevel) { this.open = true; this.remaining = Math.round(hold * this.rate / 1000); }
    else if (this.open && this.level >= closeLevel) this.remaining = Math.round(hold * this.rate / 1000);
    else if (this.remaining > 0) this.remaining--;
    else this.open = false;
    const target = this.open ? 1 : 10 ** (-range / 20);
    const coefficient = Math.exp(-1000 / (Math.max(0.1, target > this.gain ? attack : release) * this.rate));
    this.gain = target + coefficient * (this.gain - target);
    if (Math.abs(this.gain - target) < 1e-12) this.gain = target;
    return this.gain;
  }
}

const at = (parameter, index) => parameter.length === 1 ? parameter[0] : parameter[index];
const descriptor = (name, defaultValue, minValue, maxValue) =>
  ({ name, defaultValue, minValue, maxValue, automationRate: 'a-rate' });

// Node imports the pure state machines for signal tests; browsers register the
// very same implementation inside AudioWorkletGlobalScope.
if (typeof registerProcessor === 'function') {
  class CompressorProcessor extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [descriptor('threshold', -18, -60, 0), descriptor('ratio', 4, 1, 20),
        descriptor('knee', 10, 0, 40), descriptor('attack', 10, 0.1, 200),
        descriptor('release', 180, 5, 2000), descriptor('makeup', 0, -24, 24)];
    }
    constructor() {
      super(); this.state = new CompressorState(sampleRate); this.active = true;
      this.port.onmessage = event => { if (event.data === 'dispose') this.active = false; };
    }
    process(inputs, outputs, parameters) {
      if (!this.active) return false;
      const input = inputs[0], output = outputs[0], left = input[0], right = input[1] ?? left;
      for (let i = 0; i < output[0].length; i++) {
        const l = left?.[i] ?? 0, r = right?.[i] ?? 0;
        const gain = this.state.sample(l, r, at(parameters.threshold, i), at(parameters.ratio, i),
          at(parameters.knee, i), at(parameters.attack, i), at(parameters.release, i), at(parameters.makeup, i));
        output[0][i] = l * gain;
        if (output[1]) output[1][i] = r * gain;
      }
      return true;
    }
  }
  class GateProcessor extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [descriptor('threshold', -45, -80, 0), descriptor('hysteresis', 6, 0, 24),
        descriptor('attack', 2, 0.1, 100), descriptor('hold', 40, 0, 500),
        descriptor('release', 120, 5, 1500), descriptor('range', 80, 0, 80)];
    }
    constructor() {
      super(); this.state = new GateState(sampleRate); this.active = true;
      this.port.onmessage = event => { if (event.data === 'dispose') this.active = false; };
    }
    process(inputs, outputs, parameters) {
      if (!this.active) return false;
      const input = inputs[0], output = outputs[0], left = input[0], right = input[1] ?? left;
      for (let i = 0; i < output[0].length; i++) {
        const l = left?.[i] ?? 0, r = right?.[i] ?? 0;
        const gain = this.state.sample(l, r, at(parameters.threshold, i), at(parameters.hysteresis, i),
          at(parameters.attack, i), at(parameters.hold, i), at(parameters.release, i), at(parameters.range, i));
        output[0][i] = l * gain;
        if (output[1]) output[1][i] = r * gain;
      }
      return true;
    }
  }
  registerProcessor('chromaforge-production-compressor', CompressorProcessor);
  registerProcessor('chromaforge-production-gate', GateProcessor);
}
