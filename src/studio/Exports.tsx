import { nativeExportEffects } from './nativeExport';
import type { liveTrackRack } from '../native/liveTrackRack';
import { wavFrameBytes, type WavPrecision } from '../audio/wav';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import { TIMELINE_LIMITS, type TimelineState } from '../timeline/model';
import { linkedTimelineSeconds } from '../timeline/dsp';
import type { StudioPlayback } from './playback';
import type { StudioState } from './model';
import { arrangementSeconds } from './clock';
import { arrangementEndBeat, studioSecondsToBeat } from './conductor';
import { renderWindow } from './renderRange';
import { RangeAuditionPanel } from './RangeAuditionPanel';
import type { BounceRequest } from './bounceToTimeline';
import {
  BOUNCE_RATE,
  MAX_BOUNCE_SECONDS,
  MAX_STEM_ZIP_BYTES,
  bounceDurationLimit,
  stemEntry,
  stemZip,
  stemZipBytes,
  stemZipLimit,
} from './bounce';
import type { StoredEntry } from '../audio/storedZip';
import { download, fileStem } from '../ui/Sessions';
import { reportLearnAction } from '../learn/model';
import './exports.css';

const precisionName: Record<WavPrecision, string> = {
  pcm16: '16-bit PCM',
  pcm24: '24-bit PCM',
  float32: '32-bit float',
};
const precisionHelp: Record<WavPrecision, string> = {
  pcm16: 'Use 16-bit PCM for everyday playback and sharing.',
  pcm24: 'Use 24-bit PCM for high-resolution editing in a DAW.',
  float32: 'Use 32-bit float to keep the master’s floating-point sample values for editing.',
};

type Props = {
  rack: ReturnType<typeof liveTrackRack>;
  isRecording: boolean;
  recorderBusy: boolean;
  onRecordMix: (button: HTMLButtonElement) => void;
  onShowRack: () => void;
  onShowPrint: (trackId: string) => void;
  player: StudioPlayback;
  studio: StudioState;
  timeline?: TimelineState;
  bpm: number;
  name: string;
  notify: (message: string) => void;
  onWavReady: (blob: Blob, name: string) => void;
  onBusyChange?: (busy: boolean) => void;
  onBounceToTimeline: (request: BounceRequest) => Promise<{ next: TimelineState; name: string }>;
};
export function StudioExports({
  rack, isRecording, recorderBusy, onRecordMix, onShowRack, onShowPrint,
  player,
  studio,
  timeline,
  bpm,
  name,
  notify,
  onWavReady,
  onBounceToTimeline,
  onBusyChange,
}: Props) {
  const [format, setFormat] = useState('master'),
    [tail, setTail] = useState(4),
    [track, setTrack] = useState(''),
    [groupId, setGroupId] = useState('');
  const [precision, setPrecision] = useState<WavPrecision>('pcm16');
  const [selectionOn, setSelectionOn] = useState(false);
  const [rangeStart, setRangeStart] = useState('0'),
    [rangeEnd, setRangeEnd] = useState('');
  const [progress, setProgress] = useState<number | null>(null),
    [message, setMessage] = useState('');
  const [receipt, setReceipt] = useState<{ timeline: TimelineState; text: string } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const auditionRendering = useSyncExternalStore(
    player.rangeAudition.subscribe,
    () => player.rangeAudition.getSnapshot().mode === 'preparing',
  );
  const exporting = progress !== null || auditionRendering;
  useEffect(() => {
    onBusyChange?.(exporting);
    return () => onBusyChange?.(false);
  }, [exporting, onBusyChange]);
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
    t.regions ? t.regions.length > 0 : studio.arrangement.some((step) => t.clips[step.sceneId]),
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
  const groups =
    studio.routing?.groups.filter((g) => sceneTracks.some((t) => t.route?.group === g.id)) ?? [];
  const selectedGroup = groups.find((g) => g.id === groupId) ?? groups[0];
  const selected = musicalTracks.find((t) => t.id === track) ?? musicalTracks[0];
  const rackRunning = useSyncExternalStore(rack.subscribe, () => rack.read().mode === 'running');
  const anySolo = studio.tracks.some((t) => t.solo);
  const affected = format === 'midi' ? [] : nativeExportEffects(studio, bpm, sceneTracks.filter((t) => {
    if (format === 'track') return t.id === selected?.id;
    if (format === 'stems') return true;
    if (t.mute || (anySolo && !t.solo)) return false;
    if (format === 'group') return !!selectedGroup && t.route?.group === selectedGroup.id;
    return !studio.routing?.groups.some((g) => g.id === t.route?.group && g.mute);
  }));
  const beats = arrangementEndBeat(studio);
  const studioSeconds = arrangementSeconds(studio, bpm);
  const liveSeconds = Math.max(
      studioSeconds,
      linkedTimelineSeconds(timeline, format === 'stems' || format === 'track'),
    ),
    songBeats = studioSecondsToBeat(studio, liveSeconds, bpm);
  const range =
    format !== 'midi' && selectionOn
      ? {
          start: rangeStart.trim() ? Number(rangeStart) : NaN,
          end: rangeEnd.trim() ? Number(rangeEnd) : songBeats,
        }
      : undefined;
  let regionError = '',
    duration = liveSeconds + tail,
    clockDuration = duration,
    startFrame = 0;
  try {
    const window = renderWindow(studio, bpm, liveSeconds, range);
    clockDuration = window.endSeconds + tail;
    duration = clockDuration - window.startSeconds;
    startFrame = Math.round(window.startSeconds * BOUNCE_RATE);
  } catch (e) {
    regionError = (e as Error).message;
  }
  const names = musicalTracks.map(
    (part, index) => String(index + 1).padStart(2, '0') + '-' + fileStem(part.name) + '.wav',
  );
  const frames = Math.ceil(clockDuration * BOUNCE_RATE) - startFrame;
  const stemBytes = stemZipBytes(frames, names);
  const filePrecision = format === 'master' ? precision : 'float32';
  const wavBytes = frames * wavFrameBytes(filePrecision) + (filePrecision === 'float32' ? 58 : 44);
  const exportable = format === 'midi' ? beats > 0 && sceneTracks.length > 0 : liveSeconds > 0 && musicalTracks.length > 0;
  const emptyMessage = format === 'midi'
    ? 'Place a Studio clip in the arrangement to export MIDI.'
    : 'Place a clip or audio file in the arrangement to export the song.';
  const reason =
    format === 'group' && !selectedGroup
      ? 'Assign an arranged track to a mixer group first.'
      : !exportable
        ? emptyMessage
        : regionError
          ? regionError
          : format !== 'midi' && clockDuration > MAX_BOUNCE_SECONDS
            ? bounceDurationLimit
            : format === 'stems' && stemBytes > MAX_STEM_ZIP_BYTES
              ? stemZipLimit
              : '';
  const studioSource =
    format === 'track' && selected && 'trackId' in selected.selection
      ? selected.selection.trackId
      : undefined;
  const bounceReason =
    timeline && timeline.tracks.length >= TIMELINE_LIMITS.tracks
      ? `Timeline already has ${TIMELINE_LIMITS.tracks} tracks.`
      : studioSeconds + tail > MAX_BOUNCE_SECONDS
        ? bounceDurationLimit
        : '';
  async function render(toTimeline = false) {
    if (pending.current || (toTimeline ? !studioSource || bounceReason : reason)) return;
    const task = new AbortController();
    pending.current = task;
    setProgress(0);
    setReceipt(null);
    setMessage('');
    const prefix =
      fileStem(name) +
      (!toTimeline && range ? '-beats-' + range.start + '-' + Number(range.end.toFixed(3)) : '');
    const current = () => {
      if (task.signal.aborted) throw new DOMException('Export cancelled.', 'AbortError');
    };
    const begin = (p: number) => {
      if (!task.signal.aborted) setProgress(Math.min(1, Math.max(0, p)));
    };
    const warnings: string[] = [];
    try {
      if (toTimeline && studioSource) {
        setMessage('Bouncing ' + selected.name + ' to Timeline…');
        const result = await onBounceToTimeline({
          trackId: studioSource,
          tailSeconds: tail,
          signal: task.signal,
          onProgress: begin,
        });
        const text =
          'Added “' +
          result.name +
          '” at beat zero. Open Timeline and unmute its track under Session & track settings.';
        setReceipt({ timeline: result.next, text });
        notify(text);
        return;
      }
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
        const files: StoredEntry[] = [];
        for (const [index, part] of musicalTracks.entries()) {
          current();
          setMessage('Rendering ' + part.name + '…');
          const wav = await player.renderArrangement({
            ...part.selection,
            includeMutedPrints: true,
            range,
            tailSeconds: tail,
            signal: task.signal,
            onProgress: (f) => begin((index + f * 0.96) / musicalTracks.length),
          });
          files.push(
            await stemEntry(names[index], wav, task.signal, (f) =>
              begin((index + 0.96 + f * 0.04) / musicalTracks.length),
            ),
          );
        }
        current();
        download(stemZip(files), prefix + '-stems.zip');
        reportLearnAction('song-exported');
      } else {
        const single = format === 'track',
          group = format === 'group';
        const wav = await player.renderArrangement({
          ...(single ? { ...selected.selection, includeMutedPrints: true } : {}),
          ...(group ? { groupId: selectedGroup.id } : {}),
          ...(format === 'master' ? { masterPrecision: precision } : {}),
          range,
          tailSeconds: tail,
          signal: task.signal,
          onProgress: begin,
        });
        current();
        onWavReady(
          wav,
          prefix +
            '-' +
            (single
              ? fileStem(selected.name)
              : group
                ? fileStem(selectedGroup.name)
                : precision === 'pcm16'
                  ? 'mix'
                  : 'mix-' + precision) +
            '.wav',
        );
        reportLearnAction('song-exported');
        reportLearnAction(single ? 'studio-stem-exported' : 'studio-mix-exported');
        return;
      }
      const text = format === 'midi' ? 'Arrangement MIDI exported.' : 'Aligned WAV stems exported.';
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
    <details
      className="rack studio-exports"
      id="learn-song-export"
      onToggle={(e) => {
        if (!e.currentTarget.open) player.rangeAudition.stop();
      }}
    >
      <summary>
        <Download size={17} />
        <h3>Export song</h3>
        <ChevronDown size={16} />
      </summary>
      <div className="export-body">
        <p>Export the arrangement with its MIDI clips, samples, and audio takes.</p>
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
              <option value="group">Mixer group · WAV</option>
              <option value="midi">Arrangement notes · MIDI</option>
            </select>
          </label>
          {format === 'master' && (
            <label>
              WAV precision
              <select
                value={precision}
                disabled={progress !== null}
                aria-describedby="studio-master-precision-help"
                onChange={(e) => setPrecision(e.target.value as WavPrecision)}
              >
                {Object.entries(precisionName).map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {format !== 'midi' && (
            <label>
              Render range
              <select
                aria-label="Render range"
                disabled={progress !== null}
                value={selectionOn ? 'selection' : 'song'}
                onChange={(e) => setSelectionOn(e.target.value === 'selection')}
              >
                <option value="song">Entire song</option>
                <option value="selection">Selected beats</option>
              </select>
            </label>
          )}
          {range && (
            <>
              <label>
                Start beat (from zero)
                <input
                  aria-label="Render start beat"
                  type="number"
                  min="0"
                  step="any"
                  value={rangeStart}
                  disabled={progress !== null}
                  onChange={(e) => setRangeStart(e.target.value)}
                />
              </label>
              <label>
                End beat (exclusive)
                <input
                  aria-label="Render end beat"
                  type="number"
                  step="any"
                  min="0"
                  value={rangeEnd}
                  placeholder={String(Number(songBeats.toFixed(3)))}
                  disabled={progress !== null}
                  onChange={(e) => setRangeEnd(e.target.value)}
                />
              </label>
            </>
          )}
          {format === 'group' && (
            <label>
              Mixer group
              <select
                aria-label="Group to export"
                disabled={progress !== null}
                value={selectedGroup?.id ?? ''}
                onChange={(e) => setGroupId(e.target.value)}
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          )}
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
        {format === 'master' && (
          <small id="studio-master-precision-help">{precisionHelp[precision]}</small>
        )}
        {range && (
          <RangeAuditionPanel
            player={player}
            studio={studio}
            timeline={timeline}
            bpm={bpm}
            range={range}
            busy={progress !== null}
            reportedReason={reason}
          />
        )}
        {format !== 'midi' && !reason && (
          <small>
            44.1 kHz stereo · {precisionName[filePrecision]} ·{' '}
            {Math.ceil((format === 'stems' ? stemBytes : wavBytes) / 1048576)} MiB estimated
          </small>
        )}
        {studioSource && !range && (
          <p>
            Bounce {Number((studioSeconds + tail).toFixed(2))} seconds onto a new muted Timeline
            track, including the selected effects tail.
          </p>
        )}
        {range && !reason && (
          <p>
            {duration.toFixed(2)} seconds including the effects tail. Beat zero is the beginning of
            the song.
          </p>
        )}
        {reason && <p>{reason}</p>}
        {affected.length > 0 && (
          <section className="export-native-effects" aria-label="Desktop effects in this export">
            <h4>Desktop effects in this export</h4>
            <ul>
              {affected.map(({ track: t, state, printReason }) => (
                <li key={t.id}>
                  <strong>{t.name}</strong> · {t.nativeMonitor!.effect.name}.
                  {' '}{state === 'different-print' ? 'The WAV uses an earlier print with different settings.'
                    : state === 'stale-print' ? 'The source changed. The WAV uses the editable source.'
                    : state === 'bypassed-print' ? 'The printed insert is bypassed. The WAV uses the editable source.'
                    : 'The WAV uses the track without its live effect.'}
                  {' '}{printReason || <button type="button" disabled={exporting} onClick={() => onShowPrint(t.id)}>
                    Open print controls for {t.name}
                  </button>}
                </li>
              ))}
            </ul>
            {affected.some((row) => !row.printReason) && (
              <p>To include an effect in a rendered WAV or stem, open its print controls in the desktop companion.
                Choose Use live channel settings, then print or replace the insert.</p>
            )}
            <p>For a stereo recording of what you hear, start live track monitoring in the desktop companion,
              record the mix, play the arrangement and finish the recording.</p>
            <div className="export-run">
              <button type="button" disabled={exporting} onClick={onShowRack}>Open live track effects</button>
              {(rackRunning || isRecording) && (
                <button type="button" disabled={exporting || recorderBusy}
                  onClick={(e) => onRecordMix(e.currentTarget)}>
                  {isRecording ? 'Finish live mix' : 'Record live mix'}
                </button>
              )}
            </div>
          </section>
        )}
        {studio.tracks.some((t) => !!t.midiOut) && format !== 'midi' && (
          <p>
            Hardware MIDI routes send performance data during live arrangement playback. To include
            an external device’s sound, record its audio output into Timeline before rendering.
          </p>
        )}
        <div className="export-run">
          <button
            disabled={!!reason || progress !== null || auditionRendering}
            onClick={() => void render()}
          >
            {format === 'midi'
              ? 'Export arrangement MIDI'
              : format === 'stems'
                ? 'Render stems'
                : 'Render WAV'}
          </button>
          {studioSource && !range && (
            <button
              disabled={!!bounceReason || progress !== null}
              title={
                bounceReason ||
                'Create a muted audio track in Timeline with the selected effects tail'
              }
              onClick={() => void render(true)}
            >
              Bounce to Timeline
            </button>
          )}
          {progress !== null ? (
            <>
              <progress aria-label="Song export progress" value={progress} max={1} />
              <button onClick={() => pending.current?.abort()}>Cancel export</button>
            </>
          ) : (
            liveSeconds > 0 && (
              <span>
                {Math.round(liveSeconds)}s arrangement ·{' '}
                {studio.conductor?.tempo.length
                  ? (studio.conductor.tempo.length > 1 ? 'Tempo map · opens at ' : '') +
                    Number(studio.conductor.tempo[0].bpm.toFixed(2))
                  : bpm}{' '}
                BPM
              </span>
            )
          )}
        </div>
        {studioSource && bounceReason && bounceReason !== reason && <p>{bounceReason}</p>}
        {(message || (receipt?.timeline === timeline && receipt)) && (
          <p role="status">{receipt && receipt.timeline === timeline ? receipt.text : message}</p>
        )}
      </div>
    </details>
  );
}
