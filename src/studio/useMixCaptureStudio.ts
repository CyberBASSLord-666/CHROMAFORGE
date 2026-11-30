import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { StudioState } from './model';
import type { StudioPlayback } from './playback';

/** Fader gestures are a temporary audible preview. They do not fill undo history
 * or alter the saved static mix; Apply commits the whole recorded pass once. */
export function useMixCaptureStudio(
  source: StudioState,
  commit: (state: StudioState, edit?: 'keep-song-length') => void,
  player: StudioPlayback,
  notify: (message: string) => void,
) {
  const recorder = player.mixCapture;
  const capture = useSyncExternalStore(recorder.subscribe, recorder.getSnapshot);
  useEffect(() => () => {
    player.finishMixCapture('Studio closed. The mixer take is ready to review when you return.');
  }, [player]);
  const onChange = useCallback((state: StudioState, edit?: 'keep-song-length') => {
    if (!recorder.active) { commit(state, edit); return; }
    try { player.previewCapturedMix(state); }
    catch (error) { notify(error instanceof Error ? error.message : String(error)); }
  }, [recorder, player, commit, notify]);
  return { studio: capture.mode === 'recording' && recorder.source === source
    ? capture.preview ?? source : source, onChange };
}
