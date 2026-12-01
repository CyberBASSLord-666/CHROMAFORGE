import { CableCalibration } from './calibration/CableCalibration';
import { captureOffsetMs, matchesRoute, readCalibrations, sink, type RoutedContext } from './calibration/route';
import { useEffect, useId, useRef, useState } from 'react';
import { AudioLines, Circle, Headphones, Mic, Square, Upload } from 'lucide-react';
import { reportLearnAction } from '../learn/model';
import {
  beginAudioAsset,
  beginAudioTakeGroup,
  recoverAudioTakeGroups,
  finishAudioTakeGroup,
  discardAudioTakeGroup,
  type GroupDraftInfo,
  discardAudioDraft,
  finishAudioDraft,
  readTimelineAudio,
  recoverAudioDrafts,
  type AudioAssetWriter,
  type AudioDraftInfo,
} from './assets';
import { PunchRangeControl } from './PunchRangeControl';
import { PunchWindow, type PunchRange } from './punch';
import { beatToSeconds, TIMELINE_LIMITS, type TimelineAsset, type TimelineState } from './model';
import {
  inputLanes,
  routingProblem,
  type InputLayout,
  type InputLane,
  type TakePlacement,
} from './inputRouting';
import { groupAlreadyPlaced } from './recordingReceipts';
import { InputRouting } from './InputRoutingPanel';
import { openTakeInput, takeError, type InputTap, type RecordingSource } from './takeInput';
import { TakeQueue, takeStartBeat } from './takeQueue';
import { importAudioTake } from './importTake';
import './take-recorder.css';

export interface TakeRecorderProps {
  bpm: number;
  getBeat: () => number;
  getBeatBefore?: (elapsedSeconds: number) => number;
  playing: boolean;
  onPunchChange: (punch?: PunchRange) => void;
  onTake: (asset: TimelineAsset, startBeat: number) => void | Promise<void>;
  timeline: TimelineState;
  onTakeGroup: (items: TakePlacement[], beat: number, groupId: string) => void;
  onBusyChange?: (busy: boolean) => void;
  notify?: (message: string) => void;
  onPanic?: (handler: () => void) => () => void;
  getCalibrationContext?: () => Promise<AudioContext>;
  getCalibrationDestination?: () => AudioNode | undefined;
  getPrintStream?: () => MediaStream | Promise<MediaStream>;
  releasePrintStream?: (s: MediaStream) => void;
}
type Phase =
  | 'idle'
  | 'calibrating'
  | 'opening'
  | 'armed'
  | 'preparing'
  | 'recording'
  | 'saving'
  | 'retry'
  | 'importing';
interface Job {
  writer: Pick<AudioAssetWriter, 'append' | 'abort' | 'preserve'> & {
    finalize(): Promise<TakePlacement[]>;
  };
  groupId?: string;
  punch?: PunchWindow;
  discard?: boolean;
  queue: TakeQueue;
  beat: number;
  frames: number;
  saving?: boolean;
  reason: string;
  items?: TakePlacement[];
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
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [activeRoute, setActiveRoute] = useState<{ ctx: RoutedContext; id: string }>();
  const [profiles, setProfiles] = useState(readCalibrations);
  const [useMeasured, setUseMeasured] = useState(true);
  const measured = activeRoute && activeRoute.ctx.state === 'running' &&
    props.getCalibrationDestination?.()?.context === activeRoute.ctx &&
    sink(activeRoute.ctx) === activeRoute.id
      ? profiles.find(c => matchesRoute(c, device, activeRoute.id, activeRoute.ctx.sampleRate))
      : undefined;
  const correction = useMeasured ? measured : undefined;
  const [channelCount, setChannelCount] = useState(1);
  const [routingNotice, setRoutingNotice] = useState<string>();
  const [monitoring, setMonitoring] = useState(false);
  const [monitorBusy, setMonitorBusy] = useState(false);
  const [monitorNotice, setMonitorNotice] = useState<string>();
  const [monitorChannels, setMonitorChannels] = useState('0');
  const [monitorTrack, setMonitorTrack] = useState('');
  const [monitorLevel, setMonitorLevel] = useState(0.35);
  const monitorEpoch = useRef(0);
  const [layout, setLayout] = useState<InputLayout>('single');
  const [lanes, setLanes] = useState<InputLane[]>([]);
  const [groups, setGroups] = useState<GroupDraftInfo[]>([]);
  const selectedLanes = lanes.filter((l) => l.armed);
  const split = source === 'mic' && layout !== 'single';
  const room =
    TIMELINE_LIMITS.totalAssetBytes - props.timeline.assets.reduce((n, a) => n + a.bytes, 0);
  const problem = !split
    ? ''
    : routingProblem(selectedLanes, props.timeline.tracks) ||
      (props.timeline.assets.length + selectedLanes.length > TIMELINE_LIMITS.assets
        ? 'The project audio asset pool is full. Free space or arm fewer inputs.'
        : room <= selectedLanes.length * 44
          ? 'The project audio storage limit has been reached.'
          : '');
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
        ['calibrating', 'opening', 'preparing', 'recording', 'saving', 'importing', 'retry'].includes(next),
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
    ++monitorEpoch.current;
    opening.current?.abort();
    opening.current = null;
    tap.current?.close();
    tap.current = null;
    if (alive.current) {
      setInputLabel('');
      setMeter(0);
      setMonitoring(false);
      setMonitorBusy(false);
    }
  }
  async function refreshDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      if (alive.current) {
        setOutputs(list.filter(x => x.kind === 'audiooutput' && x.deviceId &&
          x.deviceId !== 'default' && x.deviceId !== 'communications'));
        setDevices(
          list.filter((x) => x.kind === 'audioinput' && x.deviceId && x.deviceId !== 'default'),
        );
      }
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
        playbackContext: source === 'mic' && correction ? activeRoute?.ctx : undefined,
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
      setChannelCount(input.availableChannels);
      setRoutingNotice(input.routingNotice);
      setMonitorNotice(input.monitorNotice);
      setMonitorChannels('0');
      setLayout('single');
      setLanes(inputLanes(input.availableChannels, 'single'));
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
        entry.beat.toFixed(2) +
        '.',
    );
  }
  async function saveJob(j: Job, retry = false) {
    j.saving = true;
    state('saving');
    say('Saving audio and preparing its waveform…');
    release();
    try {
      if (j.discard) {
        await j.queue.finish().catch(() => {});
        await j.writer.abort();
        job.current = null;
        state('idle');
        say('Recording discarded. No takes were added.');
        return;
      }
      await j.queue.finish(retry);
      if (!j.frames) {
        await j.writer.abort();
        job.current = null;
        state('idle');
        say(j.reason || (j.punch ? 'Recording ended before punch-in. Your previous takes are unchanged.' : 'No audio frames were received. Enable the input and try again.'));
        return;
      }
      j.items ??= await j.writer.finalize();
      if (j.groupId) {
        if (alive.current && !pageLeaving.current) {
          latest.current.onTakeGroup(j.items, j.beat, j.groupId);
          setLast(j.items[0].asset);
          setRecovery(false);
          reportLearnAction('timeline-recorded');
          tell(
            (j.reason ? j.reason + ' ' : '') +
              j.items.length +
              ' aligned input tracks added at beat ' +
              j.beat.toFixed(2) +
              '.',
          );
        }
      } else
        await attach({ asset: j.items[0].asset, beat: j.beat, kind: 'record', reason: j.reason });
      if (j.punch && alive.current && !pageLeaving.current) reportLearnAction('punch-recorded');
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
    if (!input || phaseRef.current !== 'armed' || problem) return;
    const { punch, tempo } = latest.current.timeline;
    if (punch && latest.current.getBeat() >= punch.endBeat) {
      say('The playhead is past punch-out. Move it before the punch range.');
      return;
    }
    const lanesInTake = split ? selectedLanes.length : 1;
    const width = split ? Math.max(...selectedLanes.map((lane) => lane.channels.length)) : input.channels;
    const totalChannels = split ? selectedLanes.reduce((sum, lane) => sum + lane.channels.length, 0) : input.channels;
    const frameBudget = Math.min(
      Math.floor((room - 44 * lanesInTake) / (2 * totalChannels)),
      Math.floor((TIMELINE_LIMITS.assetBytes - 44) / (2 * width)),
    );
    if (punch && Math.round((beatToSeconds(punch.endBeat, tempo) -
        beatToSeconds(Math.max(punch.startBeat, latest.current.getBeat()), tempo)) * input.sampleRate) > frameBudget) {
      say('This punch exceeds the available audio storage. Shorten the range or free project audio space.');
      return;
    }
    state('preparing');
    setElapsed(0);
    say('Preparing take…');
    const stoppedAnchor = latest.current.getBeat(),
      wasPlaying = latest.current.playing;
    let writer: Job['writer'] | undefined;
    let groupId: string | undefined;
    const indices = split ? selectedLanes.flatMap((l) => l.channels) : undefined;
    try {
      const time = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      if (split) {
        const group = await beginAudioTakeGroup({
          sampleRate: input.sampleRate,
          lanes: selectedLanes.map((l) => ({
            name: l.label + ' take ' + time,
            channels: l.channels.length as 1 | 2,
            label: l.label,
            target: l.target,
          })),
        });
        writer = group;
        groupId = group.id;
      } else {
        const single = await beginAudioAsset({
          name: (source === 'print' ? 'Instrument' : 'Mic') + ' take ' + time,
          sampleRate: input.sampleRate,
          channels: input.channels,
        });
        writer = {
          ...single,
          finalize: async () => [
            { asset: await single.finalize(), target: null, label: input.label },
          ],
        };
      }
      if (!alive.current || tap.current !== input) {
        await writer.abort();
        return;
      }
      const queue = new TakeQueue(writer.append, input.ack, () =>
        input.stop('Recording stopped when an audio block could not be written to disk.'),
      );
      const j: Job = { writer, groupId, queue, frames: 0, beat: stoppedAnchor, reason: '' };
      job.current = j;
      input.record(
        {
          first: (delay) => {
            j.beat = wasPlaying
              ? takeStartBeat(
                  latest.current.getBeat(),
                  latest.current.bpm,
                  true,
                  delay,
                  captureOffsetMs({
                    source, manual: advance, measurement: correction,
                    deviceId: input.deviceId, outputId: activeRoute ? sink(activeRoute.ctx) : '',
                    rate: input.sampleRate, sharedClock: input.sharedPlaybackClock === true &&
                      latest.current.getCalibrationDestination?.()?.context === activeRoute?.ctx,
                  }),
                  latest.current.getBeatBefore,
                )
              : stoppedAnchor;
            if (punch) {
              try {
                j.punch = new PunchWindow(punch, j.beat, (beat) => beatToSeconds(beat, tempo), input.sampleRate);
                j.beat = j.punch.startBeat;
                input.endPunchAt(j.punch.stopFrame);
              } catch (error) {
                j.reason = (error as Error).message;
                input.stop(j.reason);
              }
            }
          },
          chunk: (block) => {
            const audio = punch ? j.punch?.read(block) : block;
            if (!audio) {
              input.ack();
              return;
            }
            j.frames += audio[0].length;
            j.queue.push(audio);
          },
          finished: (reason) => {
            j.reason = reason;
            void saveJob(j);
          },
        },
        indices,
        width,
        frameBudget,
        punch ? Math.ceil(beatToSeconds(punch.startBeat, tempo) * input.sampleRate) : 0,
      );
      state('recording');
      say(punch ? 'Punch armed. Capturing the selected passage from ' + input.label + '.' : 'Recording ' + input.label + '.');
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
      const [single, grouped] = await Promise.all([recoverAudioDrafts(), recoverAudioTakeGroups()]);
      setDrafts(single);
      setGroups(grouped.filter((g) => !groupAlreadyPlaced(latest.current.timeline, g)));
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
  async function recoverGroup(group: GroupDraftInfo) {
    if (phaseRef.current !== 'idle') return;
    const beat = latest.current.getBeat();
    state('saving');
    try {
      const items = await finishAudioTakeGroup(group.id);
      if (!alive.current || pageLeaving.current) return;
      latest.current.onTakeGroup(
        items.map((i) => ({ ...i, target: null })),
        beat,
        group.id,
      );
      setLast(items[0].asset);
      setRecovery(false);
      reportLearnAction('timeline-recorded');
      tell(items.length + ' aligned takes recovered at the cursor.');
    } catch (e) {
      say(takeError(e));
    } finally {
      state('idle');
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
  function stopMonitor() {
    ++monitorEpoch.current;
    void tap.current?.monitor();
    if (alive.current) { setMonitoring(false); setMonitorBusy(false); }
  }
  async function toggleMonitor() {
    if (monitoring || monitorBusy) {
      stopMonitor();
      reportLearnAction('input-monitor-stopped');
      return;
    }
    const input = tap.current;
    if (!input || !['armed', 'recording'].includes(phaseRef.current)) return;
    const epoch = ++monitorEpoch.current;
    setMonitorBusy(true);
    try {
      const current = latest.current;
      const devices = current.timeline.tracks.find(track => track.id === monitorTrack)?.devices;
      await input.monitor({ channels: monitorChannels.split(',').map(Number), gain: monitorLevel,
        devices, tempo: current.timeline.tempo, beat: current.getBeat() });
      if (!alive.current || epoch !== monitorEpoch.current || tap.current !== input) return;
      setMonitoring(true);
      reportLearnAction('input-monitor-started');
      say('Input monitoring is on. The take recorder continues to capture the dry input.');
    } catch (error) {
      if (alive.current && epoch === monitorEpoch.current) say(takeError(error));
    } finally {
      if (alive.current && epoch === monitorEpoch.current) setMonitorBusy(false);
    }
  }
  useEffect(() => props.onPanic?.(() => { endAudition(); stopMonitor(); }), [props.onPanic]);
  useEffect(() => {
    const hidden = () => { if (document.hidden) stopMonitor(); };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, []);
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
        {source === 'mic' && (
          <label title="Move the recorded take earlier to compensate for measured device latency.">
            Input offset (ms)
            <input
              type="number"
              min="0"
              max="500"
              value={correction ? Number((correction.frames * 1000 / correction.rate).toFixed(3)) : advance}
              disabled={(!idle && !armed) || !!correction}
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
      {source === 'mic' && props.getCalibrationContext && props.getCalibrationDestination && (
        <>
          <CableCalibration
            input={device} outputs={outputs} available={idle} playing={props.playing}
            context={props.getCalibrationContext} destination={props.getCalibrationDestination}
            active={activeRoute} saved={measured} refresh={refreshDevices} onPanic={props.onPanic}
            onBusy={busy => state(busy ? 'calibrating' : 'idle')}
            onRoute={(ctx, id) => { setActiveRoute({ ctx, id }); setUseMeasured(true); }}
            onSaved={() => { setProfiles(readCalibrations()); setUseMeasured(true); }}
          />
          {measured && (
            <label>
              <input type="checkbox" disabled={!idle} checked={useMeasured}
                onChange={e => setUseMeasured(e.target.checked)} />
              Use measured delay for overdubs on this device pair
            </label>
          )}
        </>
      )}
      {source === 'mic' && (armed || recording) && (
        <details className="tl-details">
          <summary>Input monitoring {monitoring && <strong> · ON</strong>}</summary>
          <p>Use headphones, then enable monitoring to hear the selected input through the recorder’s output.
            Choose an audio track’s channel devices to hear its processing while the recording stays dry.
            Configure that track before enabling monitoring; stop and enable it again after changing its devices.
            Monitoring switches off when you release the input, use Panic or hide this tab.</p>
          {monitorNotice ? <p role="status">{monitorNotice}</p> : <>
            <div className="take-source">
              <label>Monitor input
                <select aria-label="Monitor input" value={monitorChannels} disabled={monitoring || monitorBusy}
                  onChange={event => setMonitorChannels(event.target.value)}>
                  {Array.from({ length: channelCount }, (_, i) => <option key={i} value={String(i)}>Input {i + 1} · mono</option>)}
                  {Array.from({ length: Math.floor(channelCount / 2) }, (_, i) =>
                    <option key={'pair' + i} value={[i * 2, i * 2 + 1].join(',')}>Inputs {i * 2 + 1}–{i * 2 + 2} · stereo</option>)}
                </select>
              </label>
              <label>Monitor channel devices
                <select aria-label="Monitor channel devices" value={monitorTrack} disabled={monitoring || monitorBusy}
                  onChange={event => setMonitorTrack(event.target.value)}>
                  <option value="">Dry input</option>
                  {props.timeline.tracks.map(track => <option key={track.id} value={track.id}>{track.name}</option>)}
                </select>
              </label>
              <label>Monitor level · {Math.round(monitorLevel * 100)}%
                <input type="range" aria-label="Monitor level" min={0} max={1} step={0.01}
                  value={monitorLevel} onChange={event => {
                    const value = event.currentTarget.valueAsNumber;
                    setMonitorLevel(value); tap.current?.setMonitorLevel(value);
                  }} />
              </label>
            </div>
            <button type="button" aria-pressed={monitoring} onClick={() => void toggleMonitor()}>
              {monitoring || monitorBusy ? 'Stop input monitoring' : 'Enable input monitoring'}
            </button>
          </>}
        </details>
      )}
      {source === 'mic' && (armed || recording) && (
        <InputRouting
          count={channelCount}
          notice={routingNotice}
          layout={layout}
          lanes={lanes}
          tracks={props.timeline.tracks}
          locked={recording}
          onLayout={(value) => {
            setLayout(value);
            setLanes(inputLanes(channelCount, value));
          }}
          onLane={(index, change) =>
            setLanes((all) => all.map((l, i) => (i === index ? { ...l, ...change } : l)))
          }
        />
      )}
      <PunchRangeControl range={props.timeline.punch} lengthBeats={props.timeline.lengthBeats}
        readCursor={props.getBeat} disabled={!idle && !armed} change={props.onPunchChange} />
      {armed && problem && <p role="alert">{problem}</p>}
      {recording && job.current?.punch && tap.current && (
        <p className="take-punch-clock" aria-live="off">
          {elapsed < job.current.punch.skipFrames / tap.current.sampleRate
            ? 'Lead-in · ' + (job.current.punch.skipFrames / tap.current.sampleRate - elapsed).toFixed(1) + ' s to punch-in'
            : 'Inside punch range'}
        </p>
      )}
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
            <button className="take-arm" onClick={record} disabled={!!problem}>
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
        {recording && job.current?.groupId && (
          <button
            onClick={() => {
              if (!window.confirm('Discard every input from this recording?')) return;
              if (job.current) job.current.discard = true;
              state('saving');
              tap.current?.stop();
            }}
          >
            Discard recording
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
              {job.current && !job.current.items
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
          {groups.length + drafts.length + orphans.length === 0 && (
            <span>No interrupted takes found.</span>
          )}
          {groups.map((g) => (
            <div key={g.id}>
              <span>
                {g.name} · {g.lanes} aligned tracks · {formatTime(g.frames / g.sampleRate)}
              </span>
              {g.frames > 0 && (
                <button onClick={() => void recoverGroup(g)}>Place aligned tracks at cursor</button>
              )}
              <button
                onClick={() => {
                  if (!window.confirm('Discard this recovered recording group?')) return;
                  void discardAudioTakeGroup(g.id)
                    .then(listRecovery)
                    .catch((e) => say(takeError(e)));
                }}
              >
                Discard recovered group
              </button>
            </div>
          ))}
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
