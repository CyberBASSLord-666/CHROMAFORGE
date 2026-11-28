import { useEffect, useState, useSyncExternalStore } from 'react';
import type { StudioPlayback } from './playback';
import type { StudioState } from './model';
import type { TimelineState } from '../timeline/model';
import { linkedTimelineSeconds } from '../timeline/dsp';
import { arrangementSeconds } from './clock';
import { MAX_BOUNCE_SECONDS, bounceDurationLimit } from './bounce';
import { studioBeatToSeconds, studioSecondsToBeat } from './conductor';
import { renderWindow, type RenderRange } from './renderRange';
import { MAX_AUDITION_SECONDS } from './rangeAudition';

export function RangeAuditionPanel({
  player,
  studio,
  timeline,
  bpm,
  range,
  busy,
  reportedReason,
}: {
  player: StudioPlayback;
  studio: StudioState;
  timeline?: TimelineState;
  bpm: number;
  range: RenderRange;
  busy: boolean;
  reportedReason: string;
}) {
  const audition = player.rangeAudition;
  const state = useSyncExternalStore(audition.subscribe, audition.getSnapshot);
  const performing = useSyncExternalStore(
    player.subscribe,
    () => player.getSnapshot().mode !== 'stopped',
  );
  const capture = useSyncExternalStore(
    player.sceneCapture.subscribe,
    () => player.sceneCapture.active,
  );
  const [seek, setSeek] = useState(String(range.start)),
    [elapsed, setElapsed] = useState(0),
    [error, setError] = useState('');
  useEffect(() => {
    setSeek(Number.isFinite(range.start) ? String(range.start) : '');
    setElapsed(0);
    setError('');
    return () => audition.stop();
  }, [audition, studio, timeline, bpm, range.start, range.end, busy]);
  useEffect(() => {
    if (state.mode !== 'playing') return;
    const timer = setInterval(() => setElapsed(audition.elapsed), 125);
    return () => clearInterval(timer);
  }, [audition, state.mode]);
  let reason = '',
    startSeconds = 0;
  try {
    const times = renderWindow(
      studio,
      bpm,
      Math.max(arrangementSeconds(studio, bpm), linkedTimelineSeconds(timeline)),
      range,
    );
    startSeconds = times.startSeconds;
    if (!arrangementSeconds(studio, bpm) && !linkedTimelineSeconds(timeline)) reason = 'Place a clip or an audio file in the arrangement first.';
    else if (times.endSeconds > MAX_BOUNCE_SECONDS) reason = bounceDurationLimit;
    else if (times.endSeconds - times.startSeconds > MAX_AUDITION_SECONDS + 1e-8)
      reason = 'Choose up to two minutes to audition.';
    else if (performing || capture) reason = 'Finish capture and stop Studio to audition.';
    else if (busy) reason = 'Wait for the current export to finish.';
  } catch (e) {
    reason = (e as Error).message;
  }
  const status = error || (reason === reportedReason ? '' : reason) || state.message;
  const target = seek.trim() ? Number(seek) : NaN;
  return (
    <section className="range-audition" aria-label="Rendered loop audition">
      <p>
        Audition the linked stereo mix on repeat. The live arrangement transport, MIDI clock and WAV
        recorder stay independent. Changing the selection or mix ends the audition.
      </p>
      <div className="export-run">
        {state.mode === 'idle' ? (
          <button
            type="button"
            title={reason || undefined}
            disabled={!!reason}
            onClick={() => {
              setError('');
              void player.auditionRange(range).catch((e) => setError((e as Error).message));
            }}
          >
            Loop selected mix
          </button>
        ) : (
          <button
            type="button"
            onClick={() =>
              audition.stop(
                state.mode === 'playing' ? 'Loop audition stopped.' : 'Loop audition cancelled.',
              )
            }
          >
            {state.mode === 'playing' ? 'Stop loop audition' : 'Cancel loop audition'}
          </button>
        )}
        {state.mode === 'preparing' && (
          <progress aria-label="Preparing loop audition" max={1} value={state.progress} />
        )}
        {state.mode === 'playing' && (
          <>
            <span aria-live="off">
              Beat {Number(studioSecondsToBeat(studio, startSeconds + elapsed, bpm).toFixed(2))}
            </span>
            <label>
              Seek to beat
              <input
                aria-label="Audition seek beat"
                type="number"
                step="any"
                min={range.start}
                max={range.end}
                value={seek}
                onChange={(e) => setSeek(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={!Number.isFinite(target) || target < range.start || target >= range.end}
              onClick={() => {
                audition.seek(studioBeatToSeconds(studio, target, bpm) - startSeconds);
                setElapsed(audition.elapsed);
              }}
            >
              Seek audition
            </button>
          </>
        )}
      </div>
      {status && <small role="status">{status}</small>}
    </section>
  );
}
