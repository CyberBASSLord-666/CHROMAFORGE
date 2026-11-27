import type { StudioState } from './model';
import { arrangementEndBeat, studioBeatToSeconds } from './conductor';
export { ArrangementClock } from './tempoClock';

export function arrangementSeconds(studio: StudioState, bpm: number) {
  return studioBeatToSeconds(studio, arrangementEndBeat(studio), bpm);
}
