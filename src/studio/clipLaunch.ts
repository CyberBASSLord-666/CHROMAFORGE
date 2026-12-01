import { bool, bounded, choice, record, textField } from '../model/types';

export const launchGrids = [0, 0.25, 0.5, 1, 2, 4, 8, 16] as const;
export type LaunchGrid = (typeof launchGrids)[number];
export const launchModes = ['trigger', 'toggle', 'gate', 'repeat'] as const;
export type LaunchMode = (typeof launchModes)[number];
export const followActions = ['none', 'stop', 'retrigger', 'next', 'previous', 'first', 'last', 'random', 'other', 'jump'] as const;
export type FollowAction = (typeof followActions)[number];
export interface ClipFollow {
  afterBeats: number;
  action: FollowAction;
  alternative: FollowAction;
  probability: number;
  seed: number;
  targetSceneId?: string;
  alternativeTargetSceneId?: string;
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
export function parseClipFollow(raw: unknown): ClipFollow {
  const f = record(raw);
  const seed = bounded(f.seed, 0, 0xffffffff, 'follow random seed');
  if (!Number.isInteger(seed)) throw Error('The follow seed must be a whole number.');
  const follow: ClipFollow = {
    afterBeats: bounded(f.afterBeats, 1, 128, 'follow interval'),
    action: choice(f.action, followActions, 'follow action'),
    alternative: choice(f.alternative, followActions, 'alternative follow action'),
    probability: bounded(f.probability, 0, 1, 'follow probability'), seed,
    ...(f.targetSceneId === undefined ? {} : { targetSceneId: textField(f.targetSceneId, 'follow jump target', 96) }),
    ...(f.alternativeTargetSceneId === undefined ? {} : { alternativeTargetSceneId: textField(f.alternativeTargetSceneId, 'alternative follow jump target', 96) }),
  };
  if (follow.action === 'jump' && !follow.targetSceneId || follow.alternative === 'jump' && !follow.alternativeTargetSceneId)
    throw Error('Choose a destination for each Jump follow action.');
  return follow;
}
export function validateFollowTargets(follow: ClipFollow | undefined, targets: ReadonlySet<string>) {
  if (!follow) return;
  if (follow.action === 'jump' && !targets.has(follow.targetSceneId!) ||
      follow.alternative === 'jump' && !targets.has(follow.alternativeTargetSceneId!))
    throw Error('A follow Jump destination no longer exists.');
}
/** Removing a destination retires only that choice; the other weighted choice
 * and its seed remain intact. Stable IDs keep jumps attached after reordering. */
export function retainFollowTargets(follow: ClipFollow | undefined, targets: ReadonlySet<string>): ClipFollow | undefined {
  if (!follow) return follow;
  let result = follow;
  if (follow.targetSceneId && !targets.has(follow.targetSceneId)) {
    const { targetSceneId: _target, ...rest } = result;
    result = { ...rest, ...(follow.action === 'jump' ? { action: 'none' as const } : {}) };
  }
  if (follow.alternativeTargetSceneId && !targets.has(follow.alternativeTargetSceneId)) {
    const { alternativeTargetSceneId: _target, ...rest } = result;
    result = { ...rest, ...(follow.alternative === 'jump' ? { alternative: 'none' as const } : {}) };
  }
  return result;
}
export function repeatInterval(grid: LaunchGrid) { return grid || 1; }
export function parseClipLaunch(raw: unknown): ClipLaunch {
  const data = record(raw);
  const mode = data.mode === undefined ? 'trigger' : choice(data.mode, launchModes, 'clip launch mode');
  const quantize = data.quantize === undefined ? 4 : data.quantize;
  if (!launchGrids.includes(quantize as LaunchGrid)) throw Error('Choose a supported clip launch grid.');
  const legato = data.legato === undefined ? false : bool(data.legato, 'legato launch');
  const follow = data.follow === undefined ? undefined : parseClipFollow(data.follow);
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
  jumpTargets: readonly string[] = scenes,
): string | null | undefined {
  const primary = draw(follow.seed, trackId, count, 0x51ed270b) < follow.probability;
  const action = primary ? follow.action : follow.alternative;
  if (action === 'none') return undefined;
  if (action === 'stop') return null;
  if (action === 'jump') {
    const target = primary ? follow.targetSceneId : follow.alternativeTargetSceneId;
    return target && jumpTargets.includes(target) ? target : undefined;
  }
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
export function chosenFollowAction(follow: ClipFollow, key: string, count: number): FollowAction {
  return draw(follow.seed, key, count, 0x51ed270b) < follow.probability ? follow.action : follow.alternative;
}
