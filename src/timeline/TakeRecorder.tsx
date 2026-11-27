import { useEffect, useId, useRef, useState } from 'react';
import { AudioLines, Circle, Headphones, Mic, Square, Upload } from 'lucide-react';
import { reportLearnAction } from '../learn/model';
import {
  beginAudioAsset,
  discardAudioDraft,
  finishAudioDraft,
  readTimelineAudio,
  recoverAudioDrafts,
  type AudioAssetWriter,
  type AudioDraftInfo,
} from './assets';
import type { TimelineAsset } from './model';
import { openTakeInput, takeError, type InputTap, type RecordingSource } from './takeInput';
import { TakeQueue, takeStartBeat } from './takeQueue';
import { importAudioTake } from './importTake';
import './take-recorder.css';

export interface TakeRecorderProps {
  bpm: number;
  getBeat: () => number;
  getBeatBefore?: (elapsedSeconds: number) => number;
  playing: boolean;
  onTake: (asset: TimelineAsset, startBeat: number) => void | Promise<void>;
  onBusyChange?: (busy: boolean) => void;
  notify?: (message: string) => void;
  onPanic?: (handler: () => void) => () => void;
  getPrintStream?: () => MediaStream | Promise<MediaStream>;
  releasePrintStream?: (s: MediaStream) => void;
}
type Phase =
  | 'idle'
  | 'opening'
  | 'armed'
  | 'preparing'
  | 'recording'
  | 'saving'
  | 'retry'
  | 'importing';
interface Job {
  writer: AudioAssetWriter;
  queue: TakeQueue;
  beat: number;
  frames: number;
  saving?: boolean;
  reason: string;
  asset?: TimelineAsset;
}
type Saved = { asset: TimelineAsset; beat: number; kind: 'import' | 'record'; reason?: string };
const formatTime = (s: number) =>
  Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const pendingKey = 'chromaforge.timeline.unattached.v1';
function unattached(): Saved[] {
  try {
    const items = JSON.parse(localStorage.getItem(pendingKey) || '[]');
    return Array.isArray(items) ? items.filter((x) => x?.asset?.id && Number.isFinite(x.beat)) : [];
  } catch {
    return [];
  }
}
function remember(entry: Saved, remove = false) {
  try {
    const all = unattached().filter((x) => x.asset.id !== entry.asset.id || x.beat !== entry.beat);
    if (!remove) all.push(entry);
    localStorage.setItem(pendingKey, JSON.stringify(all.slice(-128)));
  } catch {
    /* The in-session retry remains available if browser metadata storage is full. */
  }
}
export function TakeRecorder(props: TakeRecorderProps) {
  const latest = useRef(props);
  latest.current = props;
  const [phase, setPhase] = useState<Phase>('idle'),
    phaseRef = useRef<Phase>('idle');
  const [source, setSource] = useState<RecordingSource>('mic'),
    [device, setDevice] = useState(''),
    [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [inputLabel, setInputLabel] = useState(''),
    [meter, setMeter] = useState(0),
    [elapsed, setElapsed] = useState(0),
    [advance, setAdvance] = useState(0);
  const [message, setMessage] = useState(''),
    [last, setLast] = useState<TimelineAsset | null>(null),
    [audition, setAudition] = useState(false);
  const [drafts, setDrafts] = useState<AudioDraftInfo[]>([]),
    [orphans, setOrphans] = useState<Saved[]>([]),
    [recovery, setRecovery] = useState(false);
  const alive = useRef(true),
    tap = useRef<InputTap | null>(null),
    opening = useRef<AbortController | null>(null),
    job = useRef<Job | null>(null);
  const pending = useRef<Saved | null>(null),
    failedImport = useRef<File | null>(null),
    fileRef = useRef<HTMLInputElement>(null);
  const player = useRef<HTMLAudioElement | null>(null),
    playerUrl = useRef(''),
    auditionToken = useRef(0);
  const pageLeaving = useRef(false);
  const fileId = useId();
  function state(next: Phase) {
    phaseRef.current = next;
    if (alive.current) {
      setPhase(next);
      latest.current.onBusyChange?.(
        ['opening', 'preparing', 'recording', 'saving', 'importing', 'retry'].includes(next),
      );
    }
  }
  const say = (s: string) => {
    if (alive.current) setMessage(s);
  };
  const tell = (s: string) => {
    say(s);
    if (alive.current) latest.current.notify?.(s);
  };
  function endAudition() {
    auditionToken.current++;
    if (player.current) {
      player.current.onended = null;
      player.current.onerror = null;
      player.current.pause();
      player.current.removeAttribute('src');
      player.current.load();
      player.current = null;
    }
    if (playerUrl.current) {
      URL.revokeObjectURL(playerUrl.current);
      playerUrl.current = '';
    }
    if (alive.current) setAudition(false);
  }
  function release() {
    opening.current?.abort();
    opening.current = null;
    tap.current?.close();
    tap.current = null;
    if (alive.current) {
      setInputLabel('');
      setMeter(0);
    }
  }
  async function refreshDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      if (alive.current)
        setDevices(
          list.filter((x) => x.kind === 'audioinput' && x.deviceId && x.deviceId !== 'default'),
        );
    } catch {
      /* Opening the default input still provides a device-specific permission error. */
    }
  }
  async function enable() {
    if (phaseRef.current !== 'idle') return;
    state('opening');
    endAudition();
    say('Opening input…');
    const ac = new AbortController();
    opening.current = ac;
    try {
      const input = await openTakeInput({
        source,
        deviceId: device,
        signal: ac.signal,
        getPrintStream: latest.current.getPrintStream,
        releasePrintStream: latest.current.releasePrintStream,
        meter: (peak, s) => {
          if (alive.current) {
            setMeter(peak);
            setElapsed(s);
          }
        },
        interrupted: (s) => {
          release();
          state('idle');
          say(s);
        },
      });
      if (ac.signal.aborted || !alive.current) {
        input.close();
        return;
      }
      tap.current = input;
      setInputLabel(input.label);
      setElapsed(0);
      state('armed');
      say('Input ready. Check the meter, then record.');
      void refreshDevices();
    } catch (error) {
      if (!ac.signal.aborted) {
        release();
        state('idle');
        say(takeError(error));
      }
    }
  }
  async function attach(entry: Saved) {
    pending.current = entry;
    remember(entry);
    if (!alive.current || pageLeaving.current) return;
    await latest.current.onTake(entry.asset, entry.beat);
    remember(entry, true);
    pending.current = null;
    if (!alive.current) return;
    setLast(entry.asset);
    setRecovery(false);
    failedImport.current = null;
    reportLearnAction(entry.kind === 'record' ? 'timeline-recorded' : 'timeline-imported');
    tell(
      (entry.reason ? entry.reason + ' ' : '') +
        entry.asset.name +
        ' added at beat ' +
        (entry.beat + 1).toFixed(2) +
        '.',
    );
  }
  async function saveJob(j: Job, retry = false) {
    j.saving = true;
    state('saving');
    say('Saving audio and preparing its waveform…');
    release();
    try {
      await j.queue.finish(retry);
      if (!j.frames) {
        await j.writer.abort();
        job.current = null;
        state('idle');
        say('No audio frames were received. Enable the input and try again.');
        return;
      }
      if (!j.asset) j.asset = await j.writer.finalize();
      await attach({ asset: j.asset, beat: j.beat, kind: 'record', reason: j.reason });
      job.current = null;
      state('idle');
    } catch (error) {
      j.saving = false;
      if (!alive.current) await j.writer.preserve().catch(() => {});
      state('retry');
      say(takeError(error) + ' Your take is available for another save attempt.');
    }
  }
  async function record() {
    const input = tap.current;
    if (!input || phaseRef.current !== 'armed') return;
    state('preparing');
    setElapsed(0);
    say('Preparing take…');
    const stoppedAnchor = latest.current.getBeat(),
      wasPlaying = latest.current.playing;
    let writer: AudioAssetWriter | undefined;
    try {
      const time = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      writer = await beginAudioAsset({
        name: (source === 'print' ? 'Instrument' : 'Mic') + ' take ' + time,
        sampleRate: input.sampleRate,
        channels: input.channels,
      });
      if (!alive.current || tap.current !== input) {
        await writer.abort();
        return;
      }
      const queue = new TakeQueue(writer.append, input.ack, () =>
        input.stop('Recording stopped when an audio block could not be written to disk.'),
      );
      const j: Job = { writer, queue, frames: 0, beat: stoppedAnchor, reason: '' };
      job.current = j;
      input.record({
        first: (delay) => {
          j.beat = wasPlaying
            ? takeStartBeat(
                latest.current.getBeat(),
                latest.current.bpm,
                true,
                delay,
                source === 'mic' ? advance : 0,
                latest.current.getBeatBefore,
              )
            : stoppedAnchor;
        },
        chunk: (block) => {
          j.frames += block[0].length;
          j.queue.push(block);
        },
        finished: (reason) => {
          j.reason = reason;
          void saveJob(j);
        },
      });
      state('recording');
      say('Recording ' + input.label + '.');
    } catch (error) {
      await writer?.abort().catch(() => {});
      job.current = null;
      release();
      state('idle');
      say(takeError(error));
    }
  }
  async function importFile(file: File, beat: number) {
    if (phaseRef.current !== 'idle' && phaseRef.current !== 'retry') return;
    state('importing');
    endAudition();
    say('Importing ' + file.name + '…');
    try {
      const asset = await importAudioTake(file);
      failedImport.current = null;
      await attach({ asset, beat, kind: 'import' });
      state('idle');
    } catch (error) {
      state('retry');
      if (!pending.current) failedImport.current = file;
      say(takeError(error));
    }
  }
  function retry() {
    if (phaseRef.current !== 'retry') return;
    if (job.current) {
      void saveJob(job.current, true);
      return;
    }
    if (pending.current) {
      state('saving');
      void attach(pending.current)
        .then(() => state('idle'))
        .catch((e) => {
          state('retry');
          say(takeError(e));
        });
      return;
    }
    if (failedImport.current) void importFile(failedImport.current, latest.current.getBeat());
  }
  async function deferRetry() {
    if (phaseRef.current !== 'retry') return;
    const j = job.current,
      retained = !!j || !!pending.current;
    state('saving');
    try {
      if (j) {
        await j.writer.preserve();
        job.current = null;
      }
      pending.current = null;
      failedImport.current = null;
      state('idle');
      say(retained ? 'Audio written to disk remains in Recover interrupted takes.' : 'Ready.');
    } catch (error) {
      state('retry');
      say(takeError(error));
    }
  }
  async function listRecovery() {
    try {
      setDrafts(await recoverAudioDrafts());
      setOrphans(unattached());
      setRecovery(true);
    } catch (error) {
      say(takeError(error));
    }
  }
  async function recover(draft?: AudioDraftInfo, entry?: Saved) {
    if (phaseRef.current !== 'idle') return;
    const beat = latest.current.getBeat();
    state('saving');
    try {
      const asset = entry?.asset ?? (await finishAudioDraft(draft!.id));
      const value = { asset, beat, kind: entry?.kind ?? ('record' as const) };
      if (entry && entry.beat !== beat) remember(entry, true);
      await attach(value);
      state('idle');
    } catch (error) {
      state(pending.current ? 'retry' : 'idle');
      say(takeError(error));
    }
  }
  async function preview() {
    if (audition) {
      endAudition();
      return;
    }
    if (!last || phaseRef.current !== 'idle') return;
    endAudition();
    const token = auditionToken.current;
    try {
      const blob = await readTimelineAudio(last.id);
      if (!alive.current || token !== auditionToken.current || phaseRef.current !== 'idle') return;
      const url = URL.createObjectURL(blob);
      playerUrl.current = url;
      const audio = new Audio(url);
      player.current = audio;
      audio.onended = endAudition;
      audio.onerror = () => {
        endAudition();
        say('The take could not be auditioned.');
      };
      await audio.play();
      if (token !== auditionToken.current) return;
      setAudition(true);
      reportLearnAction('timeline-auditioned');
    } catch (error) {
      if (token === auditionToken.current) {
        endAudition();
        say(takeError(error));
      }
    }
  }
  useEffect(() => props.onPanic?.(endAudition), [props.onPanic]);
  useEffect(() => {
    alive.current = true;
    void refreshDevices();
    const media = navigator.mediaDevices;
    media?.addEventListener?.('devicechange', refreshDevices);
    function protectTake(e: BeforeUnloadEvent) {
      if (['preparing', 'recording', 'saving', 'importing', 'retry'].includes(phaseRef.current)) {
        e.preventDefault();
        e.returnValue = '';
      }
    }
    const stopOnLeave = () => {
      pageLeaving.current = true;
      const j = job.current;
      if (j && !j.saving) {
        // A terminating page cannot reliably await an audio-thread flush. Already delivered blocks
        // stay on disk and the draft lease is released on a normal or abrupt tab close.
        void j.queue
          .finish()
          .catch(() => {})
          .then(() => j.writer.preserve())
          .catch(() => {});
        job.current = null;
        say('Interrupted take kept on disk. Choose Recover interrupted takes to place it.');
      }
      release();
      endAudition();
      if (!j?.saving) state('idle');
    };
    const resumed = () => {
      pageLeaving.current = false;
    };
    window.addEventListener('beforeunload', protectTake);
    window.addEventListener('pagehide', stopOnLeave);
    window.addEventListener('pageshow', resumed);
    return () => {
      alive.current = false;
      media?.removeEventListener?.('devicechange', refreshDevices);
      window.removeEventListener('pagehide', stopOnLeave);
      window.removeEventListener('beforeunload', protectTake);
      window.removeEventListener('pageshow', resumed);
      const j = job.current;
      if (j && !j.saving) {
        // All delivered blocks remain recoverable even when the page closes before the final partial quantum.
        void j.queue
          .finish()
          .catch(() => {})
          .then(() => j.writer.preserve())
          .catch(() => {});
      }
      release();
      endAudition();
      latest.current.onBusyChange?.(false);
    };
  }, []);
  const idle = phase === 'idle',
    armed = phase === 'armed',
    recording = phase === 'recording';
  const db = meter > 0 ? Math.max(-60, 20 * Math.log10(meter)) : -60;
  return (
    <section className="take-recorder" aria-label="Timeline take recorder">
      <header>
        <span>
          <AudioLines size={16} /> Take recorder
        </span>
        <small>
          {recording ? 'RECORDING ' + formatTime(elapsed) : inputLabel || 'INPUT RELEASED'}
        </small>
      </header>
      <div className="take-source">
        <label>
          Recording source
          <select
            disabled={!idle}
            value={source}
            onChange={(e) => {
              setSource(e.target.value as RecordingSource);
              say('');
            }}
          >
            <option value="mic">Microphone / line input</option>
            {props.getPrintStream && <option value="print">Instrument output</option>}
          </select>
        </label>
        {source === 'mic' && (
          <label>
            Audio input device
            <select
              disabled={!idle && !armed}
              value={device}
              onChange={(e) => {
                if (armed) {
                  release();
                  state('idle');
                }
                setDevice(e.target.value);
                say('Enable the selected input to check levels.');
              }}
            >
              <option value="">System default</option>
              {devices.map((d, n) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || 'Input ' + (n + 1)}
                </option>
              ))}
            </select>
          </label>
        )}
        {source === 'mic' && props.playing && (
          <label title="Move the recorded take earlier to compensate for measured device latency.">
            Input offset (ms)
            <input
              type="number"
              min="0"
              max="500"
              value={advance}
              disabled={!idle && !armed}
              onChange={(e) => setAdvance(Math.min(500, Math.max(0, Number(e.target.value) || 0)))}
            />
          </label>
        )}
        <div className="take-meter">
          <span>
            Input level{' '}
            <span className="take-db" aria-hidden="true">
              {db <= -60 ? '−∞' : Math.round(db)} dBFS
            </span>
          </span>
          <meter
            aria-label="Input level"
            aria-valuetext={db <= -60 ? 'Below −60 dBFS' : Math.round(db) + ' dBFS'}
            min={-60}
            max={0}
            low={-36}
            high={-3}
            optimum={-12}
            value={Math.min(0, db)}
          />
        </div>
      </div>
      <div className="take-actions">
        {idle && (
          <button onClick={enable}>
            <Mic size={14} />
            Enable input
          </button>
        )}
        {phase === 'opening' && (
          <button
            onClick={() => {
              release();
              state('idle');
              say('Input request cancelled.');
            }}
          >
            Cancel input request
          </button>
        )}
        {armed && (
          <>
            <button className="take-arm" onClick={record}>
              <Circle size={13} />
              Record take
            </button>
            <button
              onClick={() => {
                release();
                state('idle');
                say('Input released.');
              }}
            >
              Release input
            </button>
          </>
        )}
        {recording && (
          <button
            className="take-arm"
            onClick={() => {
              state('saving');
              tap.current?.stop();
            }}
          >
            <Square size={12} />
            Finish take
          </button>
        )}
        {idle && (
          <>
            <button onClick={() => fileRef.current?.click()}>
              <Upload size={14} />
              Import audio
            </button>
            <input
              id={fileId}
              aria-label="Import timeline audio file"
              ref={fileRef}
              className="take-file"
              type="file"
              accept="audio/*,.wav,.flac,.mp3,.m4a,.ogg,.webm"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void importFile(file, latest.current.getBeat());
              }}
            />
          </>
        )}
        {last && idle && (
          <button onClick={preview}>
            <Headphones size={14} />
            {audition ? 'Stop audition' : 'Audition take'}
          </button>
        )}
        {phase === 'retry' && (
          <>
            <button onClick={retry}>{failedImport.current ? 'Retry import' : 'Retry save'}</button>
            <button onClick={deferRetry}>
              {job.current && !job.current.asset
                ? 'Keep disk-backed portion'
                : 'Return to recorder'}
            </button>
          </>
        )}
        {idle && (
          <button
            onClick={() => (recovery ? setRecovery(false) : void listRecovery())}
            aria-expanded={recovery}
          >
            Recover interrupted takes
          </button>
        )}
      </div>
      <p className="take-status" role="status">
        {message ||
          'Enable an input to check its level. The live input stays out of your speakers.'}
      </p>
      {recovery && idle && (
        <div className="take-recovery">
          {drafts.length + orphans.length === 0 && <span>No interrupted takes found.</span>}
          {drafts.map((d) => (
            <div key={d.id}>
              <span>
                {d.name} · {formatTime(d.frames / d.sampleRate)}
              </span>
              {d.frames > 0 ? (
                <button onClick={() => void recover(d)}>Place at cursor</button>
              ) : (
                <button
                  onClick={() =>
                    void discardAudioDraft(d.id)
                      .then(listRecovery)
                      .catch((e) => say(takeError(e)))
                  }
                >
                  Remove empty take
                </button>
              )}
            </div>
          ))}
          {orphans.map((e) => (
            <div key={e.asset.id + e.beat}>
              <span>
                {e.asset.name} · {formatTime(e.asset.duration)}
              </span>
              <button onClick={() => void recover(undefined, e)}>Place at cursor</button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
