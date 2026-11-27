import { BOUNCE_RATE } from './bounce';
import { studioBeatToSeconds, studioSecondsToBeat } from './conductor';
import type { StudioState } from './model';

export interface RenderRange {
  start: number;
  end: number;
}

/** Absolute Studio quarter-note positions. Linked audio uses the same wall clock. */
export function renderWindow(
  studio: StudioState,
  tempo: number,
  songSeconds: number,
  range?: RenderRange,
) {
  if (!range) return { startSeconds: 0, endSeconds: songSeconds };
  const endBeat = studioSecondsToBeat(studio, songSeconds, tempo);
  if (
    !Number.isFinite(range.start) ||
    !Number.isFinite(range.end) ||
    range.start < 0 ||
    range.end <= range.start ||
    range.end > endBeat + 0.00001
  ) {
    throw Error('Choose a start before the end, within the song.');
  }
  const startSeconds = studioBeatToSeconds(studio, range.start, tempo);
  const endSeconds = Math.min(songSeconds, studioBeatToSeconds(studio, range.end, tempo));
  if (Math.ceil(BOUNCE_RATE * endSeconds) <= Math.round(BOUNCE_RATE * startSeconds))
    throw Error('Select at least one audio frame to render.');
  return { startSeconds, endSeconds };
}
