import { ChannelDevices } from '../../src/audio/channelDevices';
import { registerProductionEffects, measureProductionEffectLatency } from '../../src/audio/trackEffects';
import { neutralChannel } from '../../src/studio/channelSettings';

const rate = 48000, frames = 16000, inputFrame = 2000;
const unity = { ...neutralChannel, compressor: true, threshold: 0, ratio: 1, makeup: 0 };
const peak = (data: Float32Array) => data.reduce((best, value, index) => index < 5000 && Math.abs(value) > Math.abs(data[best]) ? index : best, 0);
async function render(kind: 'direct' | 'raw' | 'strip', knee = 10, count = 1) {
  const ctx = new OfflineAudioContext(2, frames, rate); await registerProductionEffects(ctx);
  const buffer = ctx.createBuffer(1, frames, rate), source = ctx.createBufferSource(), disposals: (() => void)[] = [];
  const samples = buffer.getChannelData(0); samples[inputFrame] = .1;
  for (let i = 6000; i < frames - 2000; i++) samples[i] = .1 * Math.sin(2 * Math.PI * 317 * (i - 6000) / rate);
  source.buffer = buffer;
  let destination: AudioNode = ctx.destination;
  for (let i = 0; i < (kind === 'direct' ? 0 : count); i++) {
    if (kind === 'strip') {
      const strip = new ChannelDevices(ctx, destination); strip.set(unity, true); destination = strip.input;
      disposals.push(() => strip.dispose());
    } else {
      const compressor = ctx.createDynamicsCompressor();
      compressor.knee.value = knee; compressor.threshold.value = 0; compressor.ratio.value = 1;
      compressor.attack.value = unity.attack / 1000; compressor.release.value = unity.release / 1000;
      compressor.connect(destination); destination = compressor; disposals.push(() => compressor.disconnect());
    }
  }
  source.connect(destination); source.start();
  const result = await ctx.startRendering(); disposals.forEach(dispose => dispose());
  return result.getChannelData(0).slice();
}
function inspect(data: Float32Array) {
  const at = peak(data); let energy = 0, first = -1, last = -1;
  for (let i = 0; i < 5000; i++) {
    energy += data[i] ** 2;
    if (Math.abs(data[i]) > 1e-9) { if (first < 0) first = i; last = i; }
  }
  return { peak: at, peakValue: data[at], first, last, energy,
    impulseWindow: Array.from(data.slice(Math.max(0, at - 8), at + 48)) };
}
function difference(a: Float32Array, b: Float32Array) {
  let maximumError = 0;
  for (let i = 0; i < a.length; i++) maximumError = Math.max(maximumError, Math.abs(a[i] - b[i]));
  return maximumError;
}
const calibration = await measureProductionEffectLatency(rate);
const direct = await render('direct'), raw0 = await render('raw', 0), raw10 = await render('raw', 10),
  strip = await render('strip'), raw3 = await render('raw', 10, 3), strip3 = await render('strip', 10, 3);
document.querySelector('#results')!.textContent = JSON.stringify({ calibration,
  direct: inspect(direct), rawKnee0: inspect(raw0), rawKnee10: inspect(raw10), strip: inspect(strip), rawThree: inspect(raw3), stripThree: inspect(strip3),
  errors: { knee0vs10: difference(raw0, raw10), stripVsRaw: difference(strip, raw10), threeStripsVsThreeRaw: difference(strip3, raw3) },
}, null, 2);
