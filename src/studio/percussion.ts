import { DRUM_DURATIONS, drumKit } from '../audio/stem';
import type { DrumClip, DrumHit } from './model';

export const STEP_NOTES = [36, 38, 42, 39] as const;
type Family =
  | 'bass'
  | 'snare'
  | 'rim'
  | 'tom'
  | 'hat'
  | 'clap'
  | 'metal'
  | 'bell'
  | 'shaker'
  | 'skin'
  | 'wood'
  | 'whistle'
  | 'scrape'
  | 'rattle'
  | 'cuica';
type Voice = readonly [name: string, family: Family, frequency: number, seconds: number];
// GM Level 1 percussion key map, starting at note 35. Frequencies and
// envelopes are original synthesis settings. Each pitch keeps its MIDI identity.
const kit: Voice[] = [
  ['Acoustic bass drum', 'bass', 39, 0.57],
  ['Bass drum 1', 'bass', 44, DRUM_DURATIONS[0]],
  ['Side stick', 'rim', 790, 0.087],
  ['Acoustic snare', 'snare', 178, DRUM_DURATIONS[1]],
  ['Hand clap', 'clap', 0, DRUM_DURATIONS[3]],
  ['Electric snare', 'snare', 213, 0.25],
  ['Low floor tom', 'tom', 72, 0.52],
  ['Closed hi-hat', 'hat', 2520, DRUM_DURATIONS[2]],
  ['High floor tom', 'tom', 88, 0.48],
  ['Pedal hi-hat', 'hat', 3440, 0.16],
  ['Low tom', 'tom', 101, 0.44],
  ['Open hi-hat', 'hat', 2720, 0.54],
  ['Low-mid tom', 'tom', 117, 0.39],
  ['High-mid tom', 'tom', 139, 0.36],
  ['Crash cymbal 1', 'metal', 942, 1.35],
  ['High tom', 'tom', 164, 0.32],
  ['Ride cymbal 1', 'metal', 1390, 1.18],
  ['Chinese cymbal', 'metal', 708, 0.89],
  ['Ride bell', 'bell', 1520, 0.59],
  ['Tambourine', 'shaker', 2360, 0.28],
  ['Splash cymbal', 'metal', 1710, 0.54],
  ['Cowbell', 'bell', 553, 0.28],
  ['Crash cymbal 2', 'metal', 1090, 1.2],
  ['Vibraslap', 'rattle', 145, 0.4],
  ['Ride cymbal 2', 'metal', 1210, 1.1],
  ['High bongo', 'skin', 370, 0.18],
  ['Low bongo', 'skin', 258, 0.23],
  ['Muted high conga', 'skin', 315, 0.107],
  ['Open high conga', 'skin', 277, 0.3],
  ['Low conga', 'skin', 199, 0.37],
  ['High timbale', 'skin', 403, 0.26],
  ['Low timbale', 'skin', 312, 0.3],
  ['High agogo', 'bell', 940, 0.27],
  ['Low agogo', 'bell', 714, 0.3],
  ['Cabasa', 'shaker', 1220, 0.16],
  ['Maracas', 'shaker', 1750, 0.12],
  ['Short whistle', 'whistle', 1805, 0.19],
  ['Long whistle', 'whistle', 1630, 0.44],
  ['Short guiro', 'scrape', 82, 0.12],
  ['Long guiro', 'scrape', 66, 0.32],
  ['Claves', 'wood', 2300, 0.084],
  ['High wood block', 'wood', 1140, 0.091],
  ['Low wood block', 'wood', 775, 0.115],
  ['Muted cuica', 'cuica', 415, 0.14],
  ['Open cuica', 'cuica', 295, 0.28],
  ['Muted triangle', 'bell', 2910, 0.16],
  ['Open triangle', 'bell', 2750, 0.88],
];
const auxiliary: Voice = ['Auxiliary percussion', 'wood', 640, 0.1];
const voice = (note: number) => kit[note - 35] ?? auxiliary;
export const gmDrumName = (note: number) => voice(note)[0];
export const drumDuration = (note: number) => voice(note)[3];
export const drumPeriod = (clip: DrumClip) => (clip.hits ? clip.beats : 4);
export function drumHits(clip: DrumClip): DrumHit[] {
  if (clip.hits) return clip.hits;
  const hits: DrumHit[] = [];
  for (let i = 0; i < 16; i++)
    for (let row = 0; row < 4; row++)
      if (clip.steps[row][i])
        hits.push({ beat: i / 4, note: STEP_NOTES[row], velocity: row === 2 ? 107 : 127 });
  return hits;
}
/** Reusable PCM bank. All keys beyond the GM range share one auxiliary voice. */
export class PercussionKit {
  private buffers = new Map<number, AudioBuffer>();
  constructor(private ctx: BaseAudioContext) {
    drumKit(ctx).forEach((buffer, i) => this.buffers.set(STEP_NOTES[i], buffer));
  }
  sample(note: number) {
    const key = note >= 35 && note <= 81 ? note : -1;
    const cached = this.buffers.get(key);
    if (cached) return cached;
    const [, family, hz, seconds] = voice(note);
    const rate = this.ctx.sampleRate,
      buffer = this.ctx.createBuffer(1, Math.ceil(rate * seconds), rate);
    const data = buffer.getChannelData(0);
    const tau = Math.PI * 2;
    let seed = 9349 + key,
      low = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / rate,
        s = t / seconds,
        p = t * tau * hz;
      seed = (Math.imul(1664525, seed) + 1013904223) | 0;
      const noise = seed / 2147483648;
      low += 0.26 * (noise - low);
      const bright = noise - low,
        e = Math.exp(-5.8 * s),
        attack = Math.min(1, t / 0.0018);
      let x: number;
      switch (family) {
        case 'bass':
          x = 0.86 * Math.sin(p + 19 * (1 - Math.exp(-t * 34))) + 0.12 * bright * Math.exp(-t * 90);
          break;
        case 'snare':
          x = 0.48 * bright + 0.32 * Math.sin(p + 3.8 * (1 - Math.exp(-t * 52)));
          break;
        case 'hat':
          x = 0.34 * bright + 0.065 * Math.sin(p * 1.48) * Math.sin(p * 2.79);
          break;
        case 'metal':
          x =
            0.34 * bright * Math.exp(-s * 1.9) +
            0.13 * Math.sin(p) * Math.sin(p * 1.415) +
            0.085 * Math.sin(p * 2.615) * Math.sin(p * 1.131);
          break;
        case 'bell':
          x =
            0.31 * Math.sin(p) +
            0.2 * Math.sin(p * 1.473) +
            0.1 * Math.sin(p * 2.811) * Math.exp(-s * 7);
          break;
        case 'skin':
        case 'tom': {
          const phase = p + 4.7 * (1 - Math.exp(-34 * t));
          x =
            0.64 * Math.sin(phase) +
            0.18 * Math.sin(phase * (family === 'tom' ? 1.51 : 2.17)) * Math.exp(-6 * s) +
            0.12 * bright * Math.exp(-70 * t);
          break;
        }
        case 'whistle':
        case 'cuica':
          x =
            0.43 *
            Math.sin(
              p + (family === 'cuica' ? 8 : 1.6) * Math.sin(31 * t) + 3 * (1 - Math.exp(-18 * t)),
            );
          break;
        case 'wood':
        case 'rim':
          x = 0.47 * Math.sin(p) + 0.2 * Math.sin(p * 1.84) + 0.15 * bright * Math.exp(-90 * t);
          break;
        case 'shaker':
          x = 0.49 * bright * (0.69 + 0.31 * Math.sin(tau * t * 29));
          break;
        case 'scrape':
        case 'rattle':
          x = (0.43 * bright + 0.13 * Math.sin(11 * p)) * Math.pow(0.5 + 0.5 * Math.sin(p), 3);
          break;
        default:
          x = 0.48 * bright;
          break;
      }
      data[i] = attack * e * x;
    }
    this.buffers.set(key, buffer);
    return buffer;
  }
}
