/** Three separated, tapered noise bursts. The peak is capped at −30 dBFS. */
export function referenceSignal(rate: number) {
  const frames = Math.round(rate * 0.028),
    ref = new Float32Array(frames);
  let seed = 0x921764ad,
    smooth = 0;
  const chip = Math.max(2, Math.round(rate / 6500));
  let value = 0;
  for (let i = 0; i < frames; i++) {
    if (i % chip === 0) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      value = seed / 2147483648 - 1;
    }
    smooth += 0.45 * (value - smooth);
    const fade = Math.min(1, i / (rate * 0.0025), (frames - 1 - i) / (rate * 0.0025));
    ref[i] = 0.0316 * smooth * fade;
  }
  return ref;
}
export const pulseStarts = (rate: number) => [0.18, 0.86, 1.54].map((x) => Math.round(x * rate));
export const captureLength = (rate: number) => Math.ceil(rate * 2.12);
export interface Measurement {
  frames: number;
  rate: number;
  confidence: number;
  spread: number;
}

export function measureReturn(signal: Float32Array, rate: number): Measurement {
  if (
    !Number.isInteger(rate) ||
    rate < 8000 ||
    rate > 192000 ||
    signal.length !== captureLength(rate)
  )
    throw Error('Calibration stopped before all three pulses returned.');
  let peak = 0;
  for (const v of signal) {
    if (!Number.isFinite(v)) throw Error('The return contained invalid audio.');
    peak = Math.max(peak, Math.abs(v));
  }
  if (peak >= 0.985)
    throw Error('The input clipped. Lower the interface input or output gain and measure again.');
  if (peak < 0.001)
    throw Error(
      'No usable return. Check the cable, chosen output, input channel and interface gain.',
    );
  const ref = referenceSignal(rate),
    stride = Math.max(1, Math.round(rate / 12000)),
    max = Math.round(rate * 0.5);
  const results = pulseStarts(rate).map((start) => {
    function correlate(lag: number, step: number) {
      let dot = 0,
        rr = 0,
        aa = 0,
        mr = 0,
        ma = 0,
        n = 0;
      for (let i = 0; i < ref.length; i += step) {
        const r = ref[i],
          a = signal[start + lag + i];
        dot += r * a;
        rr += r * r;
        aa += a * a;
        mr += r;
        ma += a;
        n++;
      }
      return (
        (dot - (mr * ma) / n) /
        Math.sqrt(Math.max(1e-22, (rr - (mr * mr) / n) * (aa - (ma * ma) / n)))
      );
    }
    const scores = new Float32Array(Math.floor(max / stride) + 1);
    let lag = 0,
      score = 0;
    for (let i = 0; i < scores.length; i++) {
      const val = correlate(i * stride, stride);
      scores[i] = Math.abs(val);
      if (Math.abs(val) > Math.abs(score)) {
        score = val;
        lag = i * stride;
      }
    }
    const coarse = lag;
    score = 0;
    for (let i = Math.max(0, coarse - stride); i <= Math.min(max, coarse + stride); i++) {
      const val = correlate(i, 1);
      if (Math.abs(val) > Math.abs(score)) {
        score = val;
        lag = i;
      }
    }
    if (Math.abs(score) < 0.63)
      throw Error(
        'The three probe returns could not be identified. Check routing and reduce background noise.',
      );
    const guard = Math.round(0.0025 * rate);
    if (scores.some((v, i) => Math.abs(i * stride - lag) > guard && v > Math.abs(score) * 0.78))
      throw Error(
        'Two strong return paths were heard. Disable direct monitoring and extra loopback routes, then retry.',
      );
    return { lag, score };
  });
  const lags = results.map((r) => r.lag).sort((a, b) => a - b),
    spread = lags[2] - lags[0];
  if (
    spread > Math.max(4, Math.round(rate * 0.00075)) ||
    results.some((r) => Math.sign(r.score) !== Math.sign(results[0].score))
  )
    throw Error('Round-trip timing changed between pulses. Check the driver buffer and try again.');
  return {
    frames: lags[1],
    rate,
    spread,
    confidence: Math.min(...results.map((r) => Math.abs(r.score))),
  };
}
