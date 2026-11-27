export interface ArrangementStep {
  /** Optional playback length for each pass, in quarter notes. */
  beats?: number;
  /** Captured Session launches use each scene as an independent performance. */
  launch?: 'restart' | 'continue';
  id: string;
  sceneId: string;
  repeats: number;
}
export function stepBeats(step: ArrangementStep, bars: number) {
  return Math.min(bars * 4, step.beats ?? bars * 4);
}
