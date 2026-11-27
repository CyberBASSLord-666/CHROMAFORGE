// Stereo-linked feed-forward gain reduction. The second stereo input is the key.
// Envelope detection adds no lookahead and the key is never mixed into the output.
class GroupDucker extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: 'threshold',
        defaultValue: -24,
        minValue: -60,
        maxValue: 0,
        automationRate: 'k-rate',
      },
      { name: 'ratio', defaultValue: 4, minValue: 1, maxValue: 20, automationRate: 'k-rate' },
      { name: 'attack', defaultValue: 6, minValue: 0.2, maxValue: 100, automationRate: 'k-rate' },
      {
        name: 'release',
        defaultValue: 140,
        minValue: 10,
        maxValue: 1200,
        automationRate: 'k-rate',
      },
    ];
  }
  constructor() {
    super();
    this.level = 0;
    this.gain = 1;
    this.active = true;
    this.detectorRelease = Math.exp(-1 / (0.012 * sampleRate));
    this.port.onmessage = (event) => {
      if (event.data === 'dispose') this.active = false;
    };
  }
  process(inputs, outputs, p) {
    if (!this.active) return false;
    const [program, key] = inputs,
      output = outputs[0];
    const left = program[0],
      right = program[1] ?? left,
      keyL = key[0],
      keyR = key[1] ?? keyL;
    const threshold = 10 ** (p.threshold[0] / 20),
      slope = 1 - 1 / p.ratio[0];
    const a = Math.exp(-1000 / (p.attack[0] * sampleRate));
    const r = Math.exp(-1000 / (p.release[0] * sampleRate));
    for (let i = 0; i < output[0].length; i++) {
      this.level = Math.max(
        Math.abs(keyL?.[i] ?? 0),
        Math.abs(keyR?.[i] ?? 0),
        this.level * this.detectorRelease,
      );
      const target = this.level > threshold ? (threshold / this.level) ** slope : 1;
      this.gain = target + (this.gain - target) * (target < this.gain ? a : r);
      output[0][i] = (left?.[i] ?? 0) * this.gain;
      if (output[1]) output[1][i] = (right?.[i] ?? 0) * this.gain;
    }
    return true;
  }
}
registerProcessor('chromaforge-group-ducker', GroupDucker);
