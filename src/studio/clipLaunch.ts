import { bool, bounded, choice, record } from '../model/types';

export const launchGrids = [0, 0.25, 0.5, 1, 2, 4, 8, 16] as const;
export type LaunchGrid = (typeof launchGrids)[number];
export const launchModes = ['trigger', 'toggle', 'gate'] as const;
export type LaunchMode = (typeof launchModes)[number];
export const followActions = ['none', 'stop', 'retrigger', 'next', 'previous', 'first', 'last', 'random', 'other'] as const;
export type FollowAction = (typeof followActions)[number];
export interface ClipFollow {
  afterBeats: number;
  action: FollowAction;
  alternative: FollowAction;
  probability: number;
  seed: number;
}
export interface ClipLaunch {
  mode: LaunchMode;
  quantize: LaunchGrid;
  legato: boolean;
  follow?: ClipFollow;
}
export const defaultClipLaunch: Readonly<ClipLaunch> = { mode: 'trigger', quantize: 4, legato: false };
export const defaultClipFollow: Readonly<ClipFollow> = {
  afterBeats: 4, action: 'next', alternative: 'none', probability: 1, seed: 1,
};
export function parseClipLaunch(raw: unknown): ClipLaunch {
  const data = record(raw);
  const mode = data.mode === undefined ? 'trigger' : choice(data.mode, launchModes, 'clip launch mode');
  const quantize = data.quantize === undefined ? 4 : data.quantize;
  if (!launchGrids.includes(quantize as LaunchGrid)) throw Error('Choose a supported clip launch grid.');
  const legato = data.legato === undefined ? false : bool(data.legato, 'legato launch');
  let follow: ClipFollow | undefined;
  if (data.follow !== undefined) {
    const f = record(data.follow);
    const seed = bounded(f.seed, 0, 0xffffffff, 'follow random seed');
    if (!Number.isInteger(seed)) throw Error('The follow seed must be a whole number.');
    follow = {
      afterBeats: bounded(f.afterBeats, 1, 128, 'follow interval'),
      action: choice(f.action, followActions, 'follow action'),
      alternative: choice(f.alternative, followActions, 'alternative follow action'),
      probability: bounded(f.probability, 0, 1, 'follow probability'),
      seed,
    };
  }
  return { mode, quantize: quantize as LaunchGrid, legato, ...(follow ? { follow } : {}) };
}
/** An unquantized press receives the same small safety lead as a live note.
 * A quantized press always chooses the next boundary, never an elapsed beat. */
export function nextLaunchBeat(beat: number, grid: LaunchGrid, immediateBeat = beat) {
  return grid ? grid * Math.max(1, Math.ceil((beat + 1e-7) / grid)) : Math.max(0, immediateBeat);
}
function draw(seed: number, key: string, count: number, salt: number) {
  let hash = (seed ^ Math.imul(count + 1, 0x9e3779b1) ^ salt) >>> 0;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619) >>> 0;
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d) >>> 0;
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x846ca68b) >>> 0;
  return ((hash ^ (hash >>> 16)) >>> 0) / 0x100000000;
}
/** undefined keeps playing; null stops; a scene ID replaces only this track.
 * The sequence is reproducible from transport start and skips empty cells. */
export function followDestination(
  follow: ClipFollow, scenes: readonly string[], current: string, trackId: string, count: number,
): string | null | undefined {
  const action = draw(follow.seed, trackId, count, 0x51ed270b) < follow.probability
    ? follow.action : follow.alternative;
  if (action === 'none') return undefined;
  if (action === 'stop') return null;
  if (!scenes.length) return undefined;
  const index = Math.max(0, scenes.indexOf(current));
  switch (action) {
    case 'retrigger': return current;
    case 'next': return scenes[(index + 1) % scenes.length];
    case 'previous': return scenes[(index + scenes.length - 1) % scenes.length];
    case 'first': return scenes[0];
    case 'last': return scenes.at(-1)!;
    default: {
      const eligible = action === 'other' ? scenes.filter(id => id !== current) : scenes;
      if (!eligible.length) return current;
      return eligible[Math.floor(draw(follow.seed, trackId, count, 0xa1b2c3d4) * eligible.length)];
    }
  }
}
