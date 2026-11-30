import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type Ref,
  type ReactNode,
} from 'react';
import { Headphones, Pause, Play, Rewind, Download } from 'lucide-react';
import { TakeAudition } from './takeAudition';
import { TimelinePlayer, exportTimeline } from './render';
import { placeInputGroup } from './inputRouting';
import { PicturePanel } from './PicturePanel';
import { NativePrintPanel } from '../native/NativePrintPanel';
import type { Phrase } from '../loop/phrase';
import { ProjectAudio } from './ProjectAudio';
import { TakeRecorder } from './TakeRecorder';
import { AlignedStemsPanel } from './AlignedStemsPanel';
import { TimelineEditor } from './TimelineEditor';
import {
  addTimelineTake,
  beatToSeconds,
  tempoAtBeat,
  secondsToBeat,
  type TimelineAsset,
  type TimelineState,
} from './model';
import type { WavPrecision } from '../audio/wav';
import type { SynthEngine } from '../audio';
import { fileStem } from '../ui/Sessions';
import { reportLearnAction } from '../learn/model';
import './workspace.css';

export interface TimelineControls {
  toggle(): Promise<void>;
  stop(): void;
}
interface Props {
  ref?: Ref<TimelineControls>;
  engine: SynthEngine;
  timeline: TimelineState;
  onChange: (next: TimelineState) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  startAudio: () => Promise<void>;
  notify: (s: string) => void;
  onWavReady: (blob: Blob, name: string, requestDownload?: boolean) => void;
  name: string;
  keyboard: ReactNode;
  phrase: Phrase;
  onBusyChange: (busy: boolean) => void;
  onPlayChange: (playing: boolean) => void;
  beforePlay: () => void;
  focusRequest: number;
}
function clock(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}
export function TimelineWorkspace({
  ref,
  engine,
  timeline,
  onChange,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  startAudio,
  notify,
  onWavReady,
  name,
  keyboard,
  phrase,
  onBusyChange,
  onPlayChange,
  beforePlay,
  focusRequest,
}: Props) {
  const transportRoot = useRef<HTMLElement>(null);
  const subscribePanic = useCallback((handler: () => void) => engine.onPanic(handler), [engine]);
  const [player] = useState(() => new TimelinePlayer(engine));
  const [audition] = useState(() => new TakeAudition(engine, startAudio));
  const auditionStatus = useSyncExternalStore(audition.subscribe, audition.getSnapshot);
  const status = useSyncExternalStore(player.subscribe, player.getSnapshot);
  const active = status.state !== 'stopped';
  const [trackId, setTrack] = useState<string | null>(null);
  const selected = timeline.tracks.find((t) => t.id === trackId) ?? timeline.tracks[0];
  const [cursor, setCursor] = useState(0),
    [beat, setBeat] = useState(0);
  const [busy, setBusy] = useState(false),
    [bounce, setBounce] = useState<number | null>(null),
    [format, setFormat] = useState('mix'),
    [precision, setPrecision] = useState<WavPrecision>('pcm16');
  const [stemBusy, setStemBusy] = useState(false);
  const [message, setMessage] = useState('');
  const bounceTask = useRef<AbortController | null>(null),
    begin = useRef(0);
  const activeRef = useRef(active);
  activeRef.current = active;
  const beatRef = useRef(cursor);
  beatRef.current = cursor;
  const time = active ? beat : cursor;
  const position = useCallback(
    () => (activeRef.current ? player.getBeat() : beatRef.current),
    [player],
  );
  const onBusy = useCallback(
    (value: boolean) => {
      if (value) audition.stop();
      setBusy(value);
      onBusyChange(value);
    },
    [onBusyChange, audition],
  );
  useEffect(
    () => () => {
      ++begin.current;
      bounceTask.current?.abort();
      player.dispose();
      audition.dispose();
      onBusyChange(false);
      onPlayChange(false);
    },
    [player, audition, onBusyChange, onPlayChange],
  );
  useEffect(() => {
    const hidden = () => { if (document.hidden) audition.stop(); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') audition.stop(); };
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', audition.stop);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', audition.stop);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [audition]);
  useEffect(() => { audition.stop(); }, [audition, timeline]);
  const wasPlaying = useRef(false);
  useEffect(() => {
    onPlayChange(active);
    if (wasPlaying.current && !active)
      setCursor(Math.max(0, Math.min(timeline.lengthBeats, player.getBeat())));
    wasPlaying.current = active;
  }, [active, onPlayChange, player, timeline.lengthBeats]);
  useEffect(() => {
    if (status.error) {
      setMessage(status.error);
      notify(status.error);
    }
  }, [status.error, notify]);
  useEffect(() => {
    if (focusRequest) {
      transportRoot.current?.scrollIntoView({ block: 'start' });
      transportRoot.current?.focus({ preventScroll: true });
    }
  }, [focusRequest]);
  useEffect(() => {
    if (!active) return;
    const paint = () => setBeat(Math.max(0, Math.min(timeline.lengthBeats, player.getBeat())));
    paint();
    const timer = setInterval(paint, 80);
    return () => clearInterval(timer);
  }, [active, player, timeline.lengthBeats]);
  useEffect(() => {
    if (cursor > timeline.lengthBeats) setCursor(timeline.lengthBeats);
  }, [cursor, timeline.lengthBeats]);
  function stop() {
    audition.stop();
    wasPlaying.current = false;
    ++begin.current;
    const wasActive = player.getSnapshot().state !== 'stopped';
    const heard = player.getBeat();
    player.stop();
    if (wasActive) setCursor(Math.max(0, Math.min(timeline.lengthBeats, heard)));
  }
  async function toggle() {
    audition.stop();
    if (busy) return;
    if (active) {
      stop();
      return;
    }
    const token = ++begin.current;
    try {
      beforePlay();
      await startAudio();
      if (token !== begin.current) return;
      const from = cursor >= timeline.lengthBeats ? 0 : cursor;
      setBeat(from);
      await player.play(timeline, from);
    } catch (e) {
      if (token === begin.current) notify((e as Error).message);
    }
  }
  useImperativeHandle(ref, () => ({ toggle, stop }));
  function attach(asset: TimelineAsset, at: number) {
    const next = addTimelineTake(timeline, selected?.id ?? null, asset, at);
    onChange(next);
    if (!selected) setTrack(next.tracks[0].id);
    setCursor(at);
  }
  async function bounceAudio() {
    if (bounceTask.current) return;
    const task = new AbortController();
    bounceTask.current = task;
    setBounce(0);
    setMessage('');
    try {
      const wav = await exportTimeline(timeline, {
        trackId: format === 'track' ? selected?.id : undefined,
        precision,
        signal: task.signal,
        onProgress: (p: number) => {
          if (!task.signal.aborted) setBounce(p);
        },
      });
      if (task.signal.aborted) return;
      onWavReady(
        wav,
        fileStem(name) +
          '-' +
          (format === 'track' ? fileStem(selected!.name) : 'timeline-mix') +
          '.wav',
      );
      reportLearnAction('timeline-exported');
    } catch (e) {
      if (!task.signal.aborted) {
        setMessage((e as Error).message);
        notify('Timeline export failed. ' + (e as Error).message);
      }
    } finally {
      if (bounceTask.current === task) {
        bounceTask.current = null;
        setBounce(null);
        if (task.signal.aborted) setMessage('Export cancelled.');
      }
    }
  }
  const hasAudio = timeline.tracks.some((t) => t.sections.length);
  return (
    <section
      ref={transportRoot}
      tabIndex={-1}
      id="learn-timeline"
      className="linear-workspace"
      aria-label="Audio timeline"
    >
      <div className="rack linear-transport">
        <div>
          <span className="linear-symbol">
            <Headphones size={19} />
          </span>
          <h3>Audio timeline</h3>
        </div>
        <div className="linear-readout" aria-label="Timeline position">
          <b>{clock(beatToSeconds(time, timeline.tempo))}</b>
          <span>
            Bar {Math.floor(time / 4) + 1} · Beat {Math.floor(time % 4) + 1}
          </span>
        </div>
        <div className="linear-buttons">
          <button
            disabled={busy}
            aria-label="Return to timeline start"
            onClick={() => {
              stop();
              setCursor(0);
              setBeat(0);
            }}
          >
            <Rewind size={16} />
          </button>
          <button className="primary" disabled={busy || !hasAudio} onClick={() => void toggle()}>
            {active ? <Pause size={16} /> : <Play size={16} />}{' '}
            {active ? 'Pause timeline' : 'Play timeline'}
          </button>
        </div>
      </div>
      <fieldset className="linear-editor-lock" disabled={stemBusy}>
        <TakeRecorder
          bpm={tempoAtBeat(time, timeline.tempo)}
          getBeat={position}
          getBeatBefore={(elapsed) =>
            secondsToBeat(
              Math.max(0, beatToSeconds(position(), timeline.tempo) - elapsed),
              timeline.tempo,
            )
          }
          playing={active}
          onTake={attach}
          onPunchChange={(punch) => onChange({ ...timeline, punch })}
          timeline={timeline}
          onTakeGroup={(items, at, groupId) => {
            const next = placeInputGroup(timeline, items, at, groupId);
            onChange(next);
            const first = next.tracks.find((t) =>
              t.takes.some((k) => k.id === 'input-take-' + groupId + '-0'),
            );
            if (first) setTrack(first.id);
            setCursor(at);
          }}
          onBusyChange={onBusy}
          notify={notify}
          getCalibrationContext={async () => { await startAudio(); return engine.mixContext; }}
          getCalibrationDestination={() => engine.calibrationInput}
          getPrintStream={() => engine.openPrintStream()}
          onPanic={subscribePanic}
          releasePrintStream={(stream) => engine.closePrintStream(stream)}
        />
      </fieldset>
      <AlignedStemsPanel timeline={timeline} beat={time} disabled={active || busy || bounce !== null}
        onBusy={(v) => { setStemBusy(v); onBusy(v); }}
        onPlace={(next, trackId) => { onChange(next); setTrack(trackId); }} />
      <details className="rack play-along">
        <summary>Play along on the virtual keyboard</summary>
        {keyboard}
      </details>
      <fieldset className="linear-editor-lock" disabled={busy}>
        <TimelineEditor
          timeline={timeline}
          onChange={(next) => {
            if (active) stop();
            onChange(next);
          }}
          auditionStatus={auditionStatus}
          onStopAudition={audition.stop}
          onAudition={(take, at) => {
            if (busy) return;
            if (active || player.getSnapshot().state !== 'stopped') stop();
            else ++begin.current;
            if (audition.getSnapshot().state === 'idle') beforePlay();
            const asset = timeline.assets.find(a => a.id === take.assetId);
            if (!asset) return;
            try { audition.play(take, asset, at); }
            catch (error) { audition.stop(); notify((error as Error).message); }
          }}
          selectedTrackId={selected?.id ?? null}
          onSelectTrack={(id) => { audition.stop(); setTrack(id); }}
          cursorBeat={time}
          onSeek={(b) => {
            audition.stop();
            if (active) stop();
            setCursor(b);
            setBeat(b);
          }}
          playing={active}
          notify={notify}
          onUndo={() => {
            if (active) stop();
            onUndo();
          }}
          onRedo={() => {
            if (active) stop();
            onRedo();
          }}
          canUndo={canUndo}
          canRedo={canRedo}
        />
      </fieldset>
      <section className="rack linear-export" aria-label="Timeline export">
        <h3>
          <Download size={17} /> Export timeline audio
        </h3>
        <p>
          Download the edited audio from this timeline. For a mix with Studio scenes, use Studio’s
          Export song.
        </p>
        <div>
          <label>
            Timeline export format
            <select
              value={format}
              disabled={bounce !== null}
              onChange={(e) => setFormat(e.target.value)}
            >
              <option value="mix">Stereo timeline mix</option>
              <option value="track">Selected audio track</option>
            </select>
          </label>
          {format === 'mix' && (
            <label>
              Timeline mix WAV precision
              <select
                value={precision}
                disabled={bounce !== null}
                onChange={(e) => setPrecision(e.target.value as WavPrecision)}
              >
                <option value="pcm16">16-bit PCM</option>
                <option value="pcm24">24-bit PCM</option>
                <option value="float32">32-bit float</option>
              </select>
            </label>
          )}
          <button
            className="primary"
            disabled={
              !hasAudio ||
              bounce !== null ||
              busy ||
              (format === 'track' && !selected?.sections.length)
            }
            onClick={() => void bounceAudio()}
          >
            Export timeline WAV
          </button>
          {bounce !== null && (
            <>
              <progress aria-label="Timeline export progress" value={bounce} max="1" />
              <button onClick={() => bounceTask.current?.abort()}>Cancel export</button>
            </>
          )}
        </div>
        <p>
          {format === 'track' || precision === 'float32'
            ? '32-bit float preserves peaks above 0 dBFS for further mixing.'
            : 'PCM uses gentle peak protection above 90% of full scale.'}
        </p>
        <p role="status">{message}</p>
      </section>
      <PicturePanel reference={timeline.picture} seconds={beatToSeconds(time,timeline.tempo)}
        playing={status.state === 'playing'} locked={busy}
        position={() => beatToSeconds(position(),timeline.tempo)} maxSeconds={beatToSeconds(timeline.lengthBeats,timeline.tempo)}
        seek={(sec) => { if (active) stop(); const b=secondsToBeat(sec,timeline.tempo); setCursor(b); setBeat(b); }}
        change={(picture) => { if(active)stop(); const next={...timeline}; if(picture)next.picture=picture;else delete next.picture; onChange(next); }}/>
      <NativePrintPanel engine={engine} phrase={phrase} timeline={timeline} cursor={time} disabled={active || busy}
        onWavReady={onWavReady} onPlace={(next, track) => { onChange(next); setTrack(track); }} />
      <ProjectAudio assets={timeline.assets} notify={notify}
        onWavReady={(blob, filename) => onWavReady(blob, filename, true)} />
    </section>
  );
}
