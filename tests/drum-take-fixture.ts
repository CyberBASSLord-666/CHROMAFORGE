import { readFile } from 'node:fs/promises';
import { encodeWav, pcm16Code } from '../src/audio/wav';

/** Distinct numbered performances from the compact acoustic kit. The 1-1
 * strikes used to choose the broad frequency bands are excluded throughout. */
export const referenceHits = [
  [0.067,36,.90], [.244,42,.53], [.463,38,.82], [.667,42,.35],
  [.862,36,.58], [1.077,42,.75], [1.279,38,.55], [1.487,42,.48],
  [1.706,36,.84], [1.904,38,.72], [2.094,42,.56], [2.267,36,.65],
  [2.482,38,.76], [2.706,42,.70], [2.861,36,.75], [3.076,42,.45],
  [3.268,38,.66], [3.485,42,.58], [3.694,36,.69], [3.878,42,.55],
] as const;
export async function acousticDrumFixture(startSeconds = 0, inverted = false) {
  const rate = 44100, length = Math.round((4.15 + startSeconds) * rate);
  const channels = [new Float32Array(length), new Float32Array(length)];
  const stems = { 36:'36-kick', 38:'38-snare', 42:'42-closed-hat' };
  const recordings = new Map<string,Buffer>();
  for (const [i, [second,note,gain]] of referenceHits.entries()) {
    const name = stems[note] + (i % 3 ? '-1-2.wav' : '-2-2.wav');
    let data = recordings.get(name);
    if (!data) {
      data = await readFile(new URL('../public/multisamples/studio-room-kit/' + name, import.meta.url));
      recordings.set(name, data);
    }
    const offset = Math.round((startSeconds + second) * rate), payload = data.indexOf('data') + 8;
    const frames = Math.min((data.length - payload) / 2, length - offset);
    // A panned stereo take; the optional opposite-polarity channel must not cancel attacks.
    for (let j=0;j<frames;j++) {
      const pcm = gain * data.readInt16LE(payload+j*2)/32768;
      channels[0][offset+j] += pcm * (note === 42 ? .32 : .83);
      channels[1][offset+j] += inverted ? -pcm * (note === 42 ? .32 : .83) : pcm * (note === 36 ? .45 : .78);
    }
  }
  const data = new Int16Array(length*2);
  for (let i=0;i<length;i++) for (let c=0;c<2;c++) data[i*2+c] = pcm16Code(channels[c][i]);
  return encodeWav([data.buffer],rate);
}
