import { useEffect, useRef, useState } from 'react';
import { TimedDrumEditor } from './TimedDrumEditor';
import type { TimedDrumClip } from './model';
import type { StudioPlayback } from './playback';
import type { DrumAnalysisReply } from './drumTranscription.worker';
import './drum-transcription.css';

interface Props {
  bpm: number;
  beats: number;
  scene: string;
  full: boolean;
  player: StudioPlayback;
  commit: (clip: TimedDrumClip, name: string) => void;
}
export function DrumTranscription({ bpm, beats, scene, full, player, commit }: Props) {
  const [file, setFile] = useState<File>(), [start, setStart] = useState('0');
  const [url, setUrl] = useState(''), [clip, setClip] = useState<TimedDrumClip>();
  const [progress, setProgress] = useState<number | null>(null), [listening, setListening] = useState(false);
  const [message, setMessage] = useState(''), [error, setError] = useState('');
  const worker = useRef<Worker | null>(null), original = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const source = file && URL.createObjectURL(file);
    setUrl(source ?? '');
    return () => { if (source) URL.revokeObjectURL(source); };
  }, [file]);
  useEffect(() => {
    const off = player.onPreviewPanic(() => original.current?.pause());
    return () => { off(); worker.current?.terminate(); worker.current = null; player.stopDrumDraft(); };
  }, [player]);
  function reset() {
    worker.current?.terminate(); worker.current = null; original.current?.pause();
    player.stopDrumDraft(); setClip(undefined); setProgress(null); setMessage(''); setError('');
  }
  function analyse() {
    if (!file) return;
    reset();
    if (!start.trim() || !Number.isFinite(Number(start)) || Number(start) < 0) {
      setError('Enter an excerpt start of zero seconds or later.'); return;
    }
    let job: Worker;
    try {
      job = new Worker(new URL('./drumTranscription.worker.ts', import.meta.url), { type: 'module' });
    } catch { setError('The audio analysis worker could not start. Open the standalone app and try again.'); return; }
    worker.current = job;
    setProgress(0);
    const finish = () => { job.terminate(); worker.current = null; setProgress(null); };
    job.onerror = (event) => { event.preventDefault(); if (worker.current === job) { finish(); setError('The browser could not run the drum analysis.'); } };
    job.onmessageerror = () => { if (worker.current === job) { finish(); setError('The browser could not read the analysis result.'); } };
    job.onmessage = ({data}: MessageEvent<DrumAnalysisReply>) => {
      if (worker.current !== job) return;
      if ('progress' in data) { setProgress(Math.round(data.progress * 100)); return; }
      finish();
      if ('error' in data) setError(data.error);
      else { setClip(data.clip); setMessage(data.clip.hits.length + ' hits found in ' + data.seconds.toFixed(2) + ' seconds. Review the hits, then add the track.'); }
    };
    job.postMessage({blob:file,bpm,beats,start:Number(start)});
  }
  function changeClip(next: TimedDrumClip) {
    player.stopDrumDraft(); setClip(next); setMessage('Draft updated. Listen again or add it to the scene.');
  }
  async function preview() {
    if (!clip) return;
    original.current?.pause(); setError(''); setListening(true);
    try { await player.listenToDrumDraft(clip, bpm, () => setListening(false)); }
    catch (e) { setListening(false); setError(e instanceof Error ? e.message : 'Could not play the drum preview.'); }
  }
  return (
    <details className="studio-drum-import" onToggle={(event) => {
      if (!event.currentTarget.open) { player.stopDrumDraft(); original.current?.pause(); }
    }}>
      <summary>Convert a drum recording to a clip</summary>
      <p>Choose a drum-only WAV with distinct kick, snare and hi-hat attacks. The first {beats} beats from your excerpt start fill a {bpm} BPM clip in <strong>{scene}</strong>. Overlapping hits can merge.</p>
      <div className="drum-import-fields">
        <label>Drum recording WAV<input type="file" accept=".wav,audio/wav" onChange={(e) => {
          const selected = e.target.files?.[0]; if (selected) { reset(); setFile(selected); }
        }} /></label>
        <label>Excerpt start (seconds)<input type="number" min="0" step="any" value={start} onChange={(e) => {
          reset(); setStart(e.target.value); if (original.current?.readyState) original.current.currentTime = Math.max(0,Number(e.target.value)||0);
        }} /></label>
      </div>
      {url && <label>Original recording<audio ref={original} controls preload="metadata" src={url}
        aria-label="Original drum recording" onPlay={(e) => {
          player.stopDrumDraft();
          const at = Math.max(0, Number(start) || 0);
          if (e.currentTarget.currentTime < at || e.currentTarget.currentTime >= at + beats * 60 / bpm)
            e.currentTarget.currentTime = Math.min(at, e.currentTarget.duration || 0);
        }} onTimeUpdate={(e) => {
          const at = Math.max(0, Number(start) || 0);
          if (!e.currentTarget.paused && e.currentTarget.currentTime >= at + beats * 60 / bpm) {
            e.currentTarget.pause(); e.currentTarget.currentTime = at;
          }
        }}
        onLoadedMetadata={(e) => { e.currentTarget.currentTime = Math.max(0, Math.min(Number(start)||0, e.currentTarget.duration || 0)); }} /></label>}
      <div className="studio-actions">
        <button type="button" disabled={!file || progress !== null} onClick={analyse}>Detect drum hits</button>
        {progress !== null && <button type="button" onClick={() => { reset(); setMessage('Drum analysis cancelled.'); }}>Cancel analysis</button>}
      </div>
      {progress !== null && <progress aria-label="Drum analysis progress" value={progress} max="100" />}
      {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
      {clip && (
        <>
          <p>Use Next hit to review timing, velocity and drum classification. Choose Apply hit after each correction.</p>
          <TimedDrumEditor review clip={clip} onChange={changeClip} />
          <div className="studio-actions">
            <button type="button" disabled={!clip.hits.length} onClick={listening ? () => player.stopDrumDraft() : () => void preview()}>
              {listening ? 'Stop drum preview' : 'Listen to drum clip'}
            </button>
            <button type="button" disabled={full || !clip.hits.length} onClick={() => {
              player.stopDrumDraft(); original.current?.pause();
              commit(clip, (file?.name.replace(/\.wav$/i, '') || 'Transcribed') + ' drums');
              setClip(undefined); setMessage('Drum track added to ' + scene + '. Undo Studio edit removes it.');
            }}>Add as new drum track</button>
          </div>
          {full && <p>Free a Studio track before adding the clip.</p>}
        </>
      )}
    </details>
  );
}
