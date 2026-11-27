import { openWavBlob } from '../timeline/assets';
import { analyzeMelody, melodyPreview, type Transcription } from './transcribe';
import type { Bars } from '../loop/phrase';

export type MelodyRequest = { blob: Blob; bpm: number; bars: Bars; start: number };
export type MelodyReply =
  | { type: 'progress'; value: number }
  | { type: 'result'; value: Transcription; preview: Blob }
  | { type: 'error'; message: string };
self.onmessage = async ({ data }: { data: MelodyRequest }) => {
  try {
    const { blob, bpm, bars, start } = data;
    if (
      !Number.isFinite(start) ||
      start < 0 ||
      !Number.isInteger(bpm) ||
      bpm < 30 ||
      bpm > 300 ||
      ![1, 2, 4, 8].includes(bars)
    )
      throw Error('Check the excerpt start, tempo and length.');
    const reader = await openWavBlob(blob),
      from = Math.round(start * reader.sampleRate);
    if (from >= reader.frames) throw Error('The excerpt starts after the end of the WAV.');
    // The grouped low-pass averages downsample an excerpt to 8–16 kHz in small
    // file reads. Pick the channel with more signal so opposite-phase stereo
    // does not cancel a perfectly good monophonic line.
    const factor = Math.max(
        1,
        Math.ceil(reader.sampleRate / 16000),
        Math.round(reader.sampleRate / 11025),
      ),
      rate = reader.sampleRate / factor;
    const count = Math.min(
      reader.frames - from,
      Math.ceil(((bars * 4 * 60) / bpm) * reader.sampleRate),
    );
    const planes = Array.from(
        { length: reader.channels },
        () => new Float32Array(Math.ceil(count / factor)),
      ),
      energies = planes.map(() => 0);
    const stride = factor * 8192;
    let previous = -1;
    for (let pos = 0; pos < count; pos += stride) {
      const chs = await reader.readFrames(from + pos, Math.min(stride, count - pos));
      for (let c = 0; c < chs.length; c++) {
        const channel = chs[c];
        for (let i = 0; i < channel.length; i += factor) {
          let sum = 0;
          const n = Math.min(factor, channel.length - i);
          for (let j = 0; j < n; j++) sum += channel[i + j];
          const value = sum / n;
          planes[c][(pos + i) / factor] = value;
          energies[c] += value * value;
        }
      }
      self.postMessage({ type: 'progress', value: 0.15 * Math.min(1, (pos + stride) / count) });
    }
    const pcm = planes[energies.length === 2 && energies[1] > energies[0] ? 1 : 0];
    let mean = 0;
    for (const x of pcm) mean += x;
    mean /= pcm.length;
    for (let i = 0; i < pcm.length; i++) pcm[i] -= mean;
    const result = analyzeMelody(pcm, rate, bpm, bars, (f) => {
      const percent = Math.floor(15 + 85 * f);
      if (percent !== previous) {
        previous = percent;
        self.postMessage({ type: 'progress', value: percent / 100 });
      }
    });
    self.postMessage({ type: 'result', value: result, preview: melodyPreview(result) });
  } catch (e) {
    self.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
