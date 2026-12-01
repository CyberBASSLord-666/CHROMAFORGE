import { useEffect, useRef, useState } from 'react';
import { TrackInsertControls } from '../native/TrackInsertControls';
import { printTrackInsert } from '../native/trackInsert';
import type { NativePrint } from '../native/print';
import { studioBeatToSeconds } from './conductor';
import { Snowflake } from 'lucide-react';
import { inspectTimelineAudio, openWavBlob, persistAudioBatch } from '../timeline/assets';
import { FREEZE_TAIL, freezeCurrent, freezeReason, freezeSourceKey } from './freeze';
import type { StudioState, StudioTrack } from './model';
import type { StudioPlayback } from './playback';
import './locators.css';

export function FreezeTrack({
  studio,
  track,
  bpm,
  player,
  onChange,
  fail,
  onBusyChange,
}: {
  studio: StudioState;
  track: StudioTrack;
  bpm: number;
  player: StudioPlayback;
  onChange: (next: StudioState) => void;
  fail: (error: unknown) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const latest = useRef({ studio, track, bpm });
  latest.current = { studio, track, bpm };
  const job = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => () => job.current?.abort(), [player, studio, track, bpm]);
  const freezing = progress !== null;
  useEffect(() => {
    onBusyChange?.(freezing);
    return () => onBusyChange?.(false);
  }, [freezing, onBusyChange]);
  const frozen = !!track.frozen && freezeCurrent(studio, track, bpm);
  const reason = freezeReason(studio, track, bpm);
  const insert = track.frozen?.nativeInsert;
  const insertReason = freezeReason(studio, track, bpm, true);
  async function freeze(plugin?: NativePrint) {
    if (job.current || (plugin ? insertReason : reason)) return;
    const abort = new AbortController();
    job.current = abort;
    setProgress(0);
    const check = () => {
      abort.signal.throwIfAborted();
      if (
        latest.current.studio !== studio ||
        latest.current.track !== track ||
        latest.current.bpm !== bpm
      )
        throw Error('The track changed during rendering. Freeze it again.');
    };
    try {
      player.stop();
      const key = freezeSourceKey(studio, track, bpm);
      let sourceChannels: 1 | 2 = 2;
      const wav = await player.renderArrangement({
        trackId: track.id,
        freezeSource: true,
        onSourceChannels: channels => { sourceChannels = channels; },
        studioTrackOnlyLength: true,
        tailSeconds: FREEZE_TAIL,
        signal: abort.signal,
        onProgress: (n) => setProgress(n * 0.8),
      });
      check();
      const reader = await openWavBlob(wav);
      const frames = Math.round((wav.size - 58) / 8),
        count = Math.min(2048, frames);
      const tail = await reader.readFrames(frames - count, count);
      for (const channel of tail)
        for (const sample of channel)
          if (Math.abs(sample) > 0.0001)
            throw Error(
              'The effect still rings after 12 seconds. Shorten its release or feedback, or bounce the track with your chosen tail.',
            );
      const printed = plugin ? await printTrackInsert(wav, plugin, abort.signal,
        beat => studioBeatToSeconds(studio, beat, bpm)) : undefined;
      check();
      const audio = await inspectTimelineAudio(
        printed?.wav ?? wav,
        track.name + (plugin ? ' - ' + plugin.name : ' frozen') + '.wav',
        {
          signal: abort.signal,
        },
      );
      check();
      setProgress(0.93);
      await persistAudioBatch([audio], false, abort.signal);
      check();
      onChange({
        ...studio,
        tracks: studio.tracks.map((t) =>
          t === track
            ? {
                ...t,
                frozen: {
                  asset: audio.ref,
                  sourceKey: key,
                  bpm,
                  sourceChannels: printed ? 2 : sourceChannels,
                  ...(printed ? { nativeInsert: printed.nativeInsert } : {}),
                },
              }
            : t,
        ),
      });
    } catch (error) {
      if (!abort.signal.aborted) fail(error);
    } finally {
      if (job.current === abort) {
        job.current = null;
        setProgress(null);
      }
    }
  }
  function unfreeze() {
    player.stop();
    const { frozen: _cache, ...source } = track;
    onChange({ ...studio, tracks: studio.tracks.map((t) => (t === track ? source : t)) });
  }
  function toggleInsert() {
    if (!track.frozen || !insert) return;
    player.stop();
    const updated = {
      ...track,
      frozen: { ...track.frozen, nativeInsert: { ...insert, bypass: !insert.bypass } },
    };
    onChange({ ...studio, tracks: studio.tracks.map((t) => (t.id === track.id ? updated : t)) });
  }
  return (
    <>
      <details className="song-locators track-freeze">
        <summary>
          <Snowflake size={15} aria-hidden="true" /> Track freeze
          {track.frozen && (
            <span>{insert ? 'Native insert' : frozen ? 'Frozen' : 'Source changed'}</span>
          )}
        </summary>
        <p>
          {insert
            ? 'Use Native track insert below to bypass, replace or remove this track’s processed audio.'
            : frozen
              ? 'The arrangement plays the cached instrument through its original mixer strip. Session clips still play their source.'
              : track.frozen
                ? 'This source has changed. The arrangement plays it live. Refresh its cached audio or unfreeze.'
                : 'Cache this track’s arrangement as audio to reduce instrument processing. Its notes, sound design and mixer controls stay editable.'}
        </p>
        <strong>{track.name}</strong>
        {progress !== null ? (
          <p role="status">
            Freezing {Math.round(progress * 100)}%{' '}
            <button type="button" onClick={() => job.current?.abort()}>
              Cancel freeze
            </button>
          </p>
        ) : (
          <div className="locator-saved">
            {!frozen && !insert && (
              <button type="button" disabled={!!reason} onClick={() => void freeze()}>
                {track.frozen ? 'Refresh freeze' : 'Freeze track'}
              </button>
            )}
            {track.frozen && !insert && (
              <button type="button" onClick={unfreeze}>
                Unfreeze track
              </button>
            )}
          </div>
        )}
        {reason && !frozen && <p>{reason}</p>}
      </details>
      <TrackInsertControls
        key={track.id}
        trackName={track.name}
        monitorEffect={track.nativeMonitor?.effect}
        insert={insert}
        current={frozen}
        busy={freezing}
        progress={progress}
        cancel={() => job.current?.abort()}
        reason={insertReason}
        print={(plugin) => void freeze(plugin)}
        bypass={toggleInsert}
        remove={unfreeze}
      />
    </>
  );
}
