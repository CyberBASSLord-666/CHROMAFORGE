import { useState, useSyncExternalStore } from 'react';
import { appendSceneTake } from './sceneCapture';
import type { StudioPlayback } from './playback';
import type { StudioState } from './model';
export function SceneCapturePanel({
  studio,
  player,
  bpm,
  commit,
}: {
  studio: StudioState;
  player: StudioPlayback;
  bpm: number;
  commit: (s: StudioState) => void;
}) {
  const recorder = player.sceneCapture,
    state = useSyncExternalStore(recorder.subscribe, recorder.getSnapshot),
    [notice, setNotice] = useState('');
  const playing = useSyncExternalStore(
    player.subscribe,
    () => player.getSnapshot().mode !== 'stopped',
  );
  return (
    <details className="scene-capture">
      <summary>
        Capture scene launches{' '}
        {state.mode !== 'idle' && (
          <strong>{state.mode === 'review' ? 'Take ready' : state.mode}</strong>
        )}
      </summary>
      <p>
        Arm while stopped, then launch whole scenes. Stop to review and append the take to Arrange.
        Clip launches and mixer moves are outside this recording. Set the sounds and mix before
        arming.
      </p>
      <div className="studio-actions">
        {state.mode === 'idle' && (
          <button
            disabled={playing || !studio.tracks.some((t) => Object.keys(t.clips).length)}
            onClick={() => {
              try {
                setNotice('');
                player.armSceneCapture();
              } catch (e) {
                setNotice((e as Error).message);
              }
            }}
          >
            Arm scene capture
          </button>
        )}
        {state.mode === 'recording' && (
          <button onClick={() => player.stop()}>Finish scene capture</button>
        )}
        {state.mode === 'review' && (
          <button
            onClick={() => {
              try {
                const next = appendSceneTake(studio, state.take!, bpm);
                commit(next);
                recorder.discard();
                setNotice('Take appended to Arrange. Undo Studio edit removes it.');
              } catch (e) {
                setNotice((e as Error).message);
              }
            }}
          >
            Append captured take
          </button>
        )}
        {state.mode !== 'idle' && (
          <button
            onClick={() => {
              recorder.discard();
              setNotice('Scene capture discarded.');
            }}
          >
            {state.mode === 'review' ? 'Discard scene take' : 'Cancel scene capture'}
          </button>
        )}
      </div>
      <p role="status">
        {state.mode === 'armed'
          ? 'Armed · launch a scene to start.'
          : state.mode === 'recording'
            ? state.message ||
              'Recording · ' + state.launches + ' scene launch' + (state.launches === 1 ? '' : 'es')
            : state.mode === 'review'
              ? notice ||
                'Take ready · ' +
                  state.launches +
                  ' launches · ' +
                  Number(state.take!.end.toFixed(3)) +
                  ' beats.' +
                  (state.message ? ' ' + state.message : '')
              : state.message || notice}
      </p>
    </details>
  );
}
