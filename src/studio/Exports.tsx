import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import type { TimelineState } from '../timeline/model';
import { hasTimelineAudio, timelineSeconds } from '../timeline/dsp';
import type { StudioPlayback } from './playback';
import type { StudioState } from './model';
import { download, fileStem } from '../ui/Sessions';
import { reportLearnAction } from '../learn/model';
import './exports.css';

type Props = {
  player: StudioPlayback;
  studio: StudioState;
  timeline?: TimelineState;
  bpm: number;
  name: string;
  notify: (message: string) => void;
};
export function StudioExports({ player, studio, timeline, bpm, name, notify }: Props) {
  const [format, setFormat] = useState('master'),
    [tail, setTail] = useState(4),
    [track, setTrack] = useState('');
  const [progress, setProgress] = useState<number | null>(null),
    [message, setMessage] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [player, studio, timeline, bpm],
  );
  useEffect(() => {
    setProgress(null);
    setMessage('');
  }, [studio, timeline, bpm]);
  const sceneTracks = studio.tracks.filter((t) =>
    studio.arrangement.some((step) => t.clips[step.sceneId]),
  );
  const musicalTracks = [
    ...sceneTracks.map((t) => ({
      id: t.id,
      name: t.name,
      selection: { trackId: t.id },
    })),
    ...(timeline?.tracks.filter((t) => t.sections.length) ?? []).map((t) => ({
      id: 'audio/' + t.id,
      name: t.name,
      selection: { timelineTrackId: t.id },
    })),
  ];
  const selected = musicalTracks.find((t) => t.id === track) ?? musicalTracks[0];
  const beats = studio.arrangement.reduce(
    (n, s) => n + (studio.scenes.find((x) => x.id === s.sceneId)?.bars ?? 0) * 4 * s.repeats,
    0,
  );
  const liveSeconds = Math.max(
      (beats * 60) / bpm,
      timeline && hasTimelineAudio(timeline) ? timelineSeconds(timeline) : 0,
    ),
    duration = liveSeconds + tail;
  const stemBytes = duration * 44100 * 8 * musicalTracks.length;
  const reason =
    !beats || !(format === 'midi' ? sceneTracks.length : musicalTracks.length)
      ? 'Add a scene containing a clip to Arrange to enable song export.'
      : format !== 'midi' && duration > 240
        ? 'The audio render limit is four minutes including the tail. Shorten the arrangement or choose MIDI.'
        : format === 'stems' && stemBytes > 96 * 1024 * 1024
          ? 'This set of stems exceeds 96 MiB. Export one track at a time.'
          : '';
  async function render() {
    if (pending.current || reason) return;
    const task = new AbortController();
    pending.current = task;
    setProgress(0);
    setMessage('');
    const prefix = fileStem(name);
    const current = () => {
      if (task.signal.aborted) throw new DOMException('Export cancelled.', 'AbortError');
    };
    const begin = (p: number) => {
      if (!task.signal.aborted) setProgress(Math.min(1, Math.max(0, p)));
    };
    const warnings: string[] = [];
    try {
      if (format === 'midi') {
        const { encodeArrangementMidi } = await import('./songMidi');
        current();
        download(
          new Blob([encodeArrangementMidi(studio, bpm, (notice) => warnings.push(notice))], {
            type: 'audio/midi',
          }),
          prefix + '-arrangement.mid',
        );
        reportLearnAction('song-exported');
      } else if (format === 'stems') {
        const { zipSync } = await import('fflate');
        const files: Record<string, Uint8Array> = {};
        for (const [index, part] of musicalTracks.entries()) {
          current();
          setMessage('Rendering ' + part.name + '…');
          const wav = await player.renderArrangement({
            ...part.selection,
            tailSeconds: tail,
            signal: task.signal,
            onProgress: (f) => begin((index + f) / musicalTracks.length),
          });
          files[String(index + 1).padStart(2, '0') + '-' + fileStem(part.name) + '.wav'] =
            new Uint8Array(await wav.arrayBuffer());
        }
        current();
        const zip = zipSync(files, { level: 0 });
        download(
          new Blob([new Uint8Array(zip)], { type: 'application/zip' }),
          prefix + '-stems.zip',
        );
        reportLearnAction('song-exported');
      } else {
        const single = format === 'track';
        const wav = await player.renderArrangement({
          ...(single ? selected.selection : {}),
          tailSeconds: tail,
          signal: task.signal,
          onProgress: begin,
        });
        current();
        download(wav, prefix + '-' + (single ? fileStem(selected.name) : 'mix') + '.wav');
        reportLearnAction('song-exported');
      }
      const text =
        format === 'midi'
          ? 'Arrangement MIDI exported.'
          : format === 'stems'
            ? 'Aligned WAV stems exported.'
            : 'Arrangement WAV exported.';
      setMessage([text, ...warnings].join(' '));
      notify(text);
    } catch (e) {
      if (!task.signal.aborted) {
        setMessage((e as Error).message);
        notify('Export failed. ' + (e as Error).message);
      }
    } finally {
      if (pending.current === task) {
        pending.current = null;
        setProgress(null);
        if (task.signal.aborted) setMessage('Export cancelled.');
      }
    }
  }
  return (
    <details className="rack studio-exports" id="learn-song-export">
      <summary>
        <Download size={17} />
        <h3>Export song</h3>
        <ChevronDown size={16} />
      </summary>
      <div className="export-body">
        <p>Render arranged scenes and audio timeline comps together from bar one.</p>
        <div className="export-fields">
          <label>
            File to export
            <select
              value={format}
              disabled={progress !== null}
              onChange={(e) => {
                setFormat(e.target.value);
                setMessage('');
              }}
            >
              <option value="master">Stereo mix · WAV</option>
              <option value="stems">All track stems · ZIP</option>
              <option value="track">One track stem · WAV</option>
              <option value="midi">Arrangement notes · MIDI</option>
            </select>
          </label>
          {format === 'track' && (
            <label>
              Stem track
              <select
                disabled={progress !== null}
                value={selected?.id ?? ''}
                onChange={(e) => setTrack(e.target.value)}
              >
                {musicalTracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {format !== 'midi' && (
            <label>
              Effects tail
              <select
                disabled={progress !== null}
                value={tail}
                onChange={(e) => setTail(+e.target.value)}
              >
                {[0, 2, 4, 8, 12].map((n) => (
                  <option key={n} value={n}>
                    {n} seconds
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <p>
          {format === 'midi'
            ? 'Synth and drum parts transfer as MIDI. Use WAV stems for sample audio or for the original synth sound.'
            : format === 'master'
              ? 'The stereo mix includes mixer settings, effects and master protection.'
              : 'Stems share the same start time and duration. Each includes its track effects, level and pan. Mute and solo are ignored for isolated stems.'}
        </p>
        {reason && <p>{reason}</p>}
        <div className="export-run">
          <button disabled={!!reason || progress !== null} onClick={() => void render()}>
            {format === 'midi'
              ? 'Export arrangement MIDI'
              : format === 'stems'
                ? 'Render stems'
                : 'Render WAV'}
          </button>
          {progress !== null ? (
            <>
              <progress aria-label="Song export progress" value={progress} max={1} />
              <button onClick={() => pending.current?.abort()}>Cancel export</button>
            </>
          ) : (
            beats > 0 && (
              <span>
                {Math.round(liveSeconds)}s arrangement · {bpm} BPM
              </span>
            )
          )}
        </div>
        {message && <p role="status">{message}</p>}
      </div>
    </details>
  );
}
