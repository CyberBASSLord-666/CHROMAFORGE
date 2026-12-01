/** Fit a known-frequency tone and a constant offset. Unlike a rectangular DFT
 * magnitude, the fit remains phase-independent for non-integer-cycle windows. */
export function toneAmplitude(samples: ArrayLike<number>, frequency: number, sampleRate: number): number {
  const count = samples.length;
  if (!Number.isInteger(count) || count < 3 || !Number.isFinite(sampleRate) || sampleRate <= 0 ||
      !Number.isFinite(frequency) || frequency <= 0 || frequency >= sampleRate / 2)
    throw new RangeError('Choose a finite tone below Nyquist and at least three samples.');

  let x = 0, c = 0, s = 0, cc = 0, ss = 0, cs = 0, xc = 0, xs = 0;
  for (let i = 0; i < count; i++) {
    const value = samples[i];
    if (!Number.isFinite(value)) throw new RangeError('Tone samples must be finite.');
    const phase = 2 * Math.PI * frequency * i / sampleRate;
    const cosine = Math.cos(phase), sine = Math.sin(phase);
    x += value; c += cosine; s += sine;
    cc += cosine * cosine; ss += sine * sine; cs += cosine * sine;
    xc += value * cosine; xs += value * sine;
  }
  // Center all three columns to fit DC independently of the tone. Then solve
  // the actual 2x2 Gram matrix: sine/cosine need not be orthogonal in this window.
  cc -= c * c / count; ss -= s * s / count; cs -= c * s / count;
  xc -= x * c / count; xs -= x * s / count;
  const determinant = cc * ss - cs * cs;
  if (!(cc > 0 && ss > 0 && determinant > 32 * Number.EPSILON * cc * ss))
    throw new RangeError('The window cannot distinguish this tone from a constant.');
  return Math.hypot((xc * ss - xs * cs) / determinant, (xs * cc - xc * cs) / determinant);
}
