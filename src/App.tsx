import { liveTrackRack } from './native/liveTrackRack';
import { workspaceShortcut } from './ui/workspaceShortcut';
import { workspaceURL } from './workspace';
export { workspaceShortcut } from './ui/workspaceShortcut';
import type { MidiDeviceProgram } from './devices/program';
import { collectProjectAudio } from './studio/freeze';
import { recordedAudition } from './model/recordedPatch';
import type { WavPrecision } from './audio/wav';
import type { Groove } from './loop/groove';
import { withStudioGrooves } from './studio/clipGroove';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Activity,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Download,
  FolderOpen,
  Search,
  AudioLines,
  PanelsTopLeft,
  Layers3,
  Maximize2,
  Minimize2,
  Play,
  Power,
  Radio,
  SlidersHorizontal,
  Square,
  TriangleAlert,
  Unplug,
  Waypoints,
} from 'lucide-react';
import { DesktopDownload } from './ui/DesktopDownload';
import { Instrument } from './instrument';
import { hasLargeUserShelf, readUserShelf } from './design/presetBank';
import {
  FACTORY_PRESETS,
  exportProject,
  serializeProject,
  loadUserPresets,
  makeProject,
  newId,
  defaultControllerSettings,
  type KeyboardSettings,
  type Patch,
  type Project,
} from './model';
import { Learning } from './learn/Learning';
import { reportLearnAction, type LearnDestination } from './learn/model';
import { emptyTimeline, changeTempoPoint } from './timeline/model';
import type { PackageTransferOptions } from './timeline/package';
import type { TimelineControls } from './timeline/TimelineWorkspace';
import {
  DraftRecovery,
  DraftStatus,
  initialDraftSessionId,
  useDraftRecovery,
} from './ui/DraftRecovery';
import { PerformanceNav } from './ui/PerformanceNav';
import { QuickActions, type WorkspaceAction } from './ui/QuickActions';
import { projectJSONFile } from './ui/projectTransfer';
import { StudioExports } from './studio/Exports';
import type { SongClipboard } from './studio/LinearArrangement';
import type { ConsolidateRequest } from './studio/consolidateRange';
import type { BounceRequest } from './studio/bounceToTimeline';
import { StudioPlayback } from './studio/playback';
import type { MidiSongImportResult } from './studio/MidiSongImport';
import { emptyStudio } from './studio/model';
import { arrangementEndBeat, CONDUCTOR_LIMITS } from './studio/conductor';
import { linkedTimelineSeconds } from './timeline/dsp';
import { ArrangementHistory, type EditScope, type HistoryDirection } from './studio/arrangementHistory';
import type { Phrase } from './loop/phrase';
import { ArpPanel } from './arp/ArpPanel';
import { CapturePanel } from './capture/CapturePanel';
import { PhraseEditor } from './editor/PhraseEditor';
import { ClipSources } from './composer/ClipSources';
import { LoopPanel } from './loop/LoopPanel';
import { Stage } from './stage/Stage';
import { emptyPhrase } from './loop/phrase';
import { FaderBank } from './ui/FaderBank';
import { Keyboard } from './ui/Keyboard';
import { Macros } from './ui/Macros';
import { Dialog } from './ui/Dialog';
import { OptionalPanelBoundary } from './ui/OptionalPanelBoundary';
import { WavReceipt } from './ui/WavReceipt';
import {
  listRecordings, loadLastWav, storeLastWav, watchRecordings, wavStorageError,
  type RecordingSource, type SavedWav,
} from './ui/wavRecovery';
import {
  download,
  fileStem,
  listSessions,
  readSessionAsync,
  rememberSession,
  storeSessionAsync,
  type SessionEntry,
} from './ui/Sessions';
const DeviceWorkshop = lazy(() => import('./devices/DeviceWorkshop').then((m) => ({ default: m.DeviceWorkshop })));
const Recordings = lazy(() =>
  import('./ui/Recordings').then((module) => ({ default: module.Recordings })),
);
const TimelineWorkspace = lazy(() =>
  import('./timeline/TimelineWorkspace').then((m) => ({ default: m.TimelineWorkspace })),
);
const MidiSongImport = lazy(() =>
  import('./studio/MidiSongImport').then((m) => ({ default: m.MidiSongImport })),
);
const Studio = lazy(() => import('./studio/Studio').then((m) => ({ default: m.Studio })));
const PresetManager = lazy(() =>
  import('./design/PresetBrowser').then((m) => ({ default: m.PresetManager })),
);
const SoundDesigner = lazy(() =>
  import('./design/Editor').then((m) => ({ default: m.SoundDesigner })),
);
const Handbook = lazy(() => import('./ui/Handbook').then((m) => ({ default: m.Handbook })));
const MidiPanel = lazy(() => import('./midi/MidiPanel').then((m) => ({ default: m.MidiPanel })));
const ProjectDesk = lazy(() => import('./ui/ProjectDesk').then((m) => ({ default: m.ProjectDesk })));
const LiveTrackRackPanel = lazy(() =>
  import('./native/LiveTrackRackPanel').then((m) => ({ default: m.LiveTrackRackPanel })),
);
const WAV_DOWNLOAD_SETTING = 'chromaforge.wav-download-mode';
const loadingPanel = (
  <p className="panel-loading" role="status">
    Opening workspace…
  </p>
);
type Panel =
  | 'projects'
  | 'midi'
  | 'presets'
  | 'guide'
  | 'handbook'
  | 'diagnostics'
  | 'commands'
  | null;
const titles = {
  commands: 'Find a command',
  projects: 'Project desk',
  midi: 'MIDI connections',
  presets: 'Preset browser',
  guide: 'Quick start',
  handbook: 'Musician’s handbook',
  diagnostics: 'Instrument diagnostics',
};
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
function Prism() {
  return (
    <svg viewBox="0 0 42 40" width="37" height="37" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round">
        <path d="M21 3 40 36H2Z" />
        <path d="m21 11 12 21H9Z" />
        <path d="m21 19 5 9H16Z" />
      </g>
    </svg>
  );
}
export function App({ instrument: i, takeStartupCommand }: {
  instrument: Instrument;
  takeStartupCommand: () => boolean;
}) {
  const patch = useSyncExternalStore(i.subscribe, i.getPatch),
    midi = useSyncExternalStore(i.midi.subscribe, i.midi.getSnapshot),
    loop = useSyncExternalStore(i.loop.subscribe, i.loop.getSnapshot),
    arp = useSyncExternalStore(i.arp.subscribe, i.arp.getSnapshot);
  const [panel, setPanel] = useState<Panel>(null),
    [view, setView] = useState<'perform' | 'design' | 'studio' | 'timeline'>('perform'),
    [designSection, setDesignSection] = useState<'Mappings' | 'Oscillators'>('Oscillators');
  const [audio, setAudio] = useState<string>(i.audio.state),
    [bankMessage, setBankMessage] = useState(i.audio.recordedSoundMessage),
    [bankState, setBankState] = useState(i.audio.recordedSoundState),
    [starting, setStarting] = useState(false),
    [focused, setFocused] = useState(false);
  const [resetKey, setResetKey] = useState(0),
    [rec, setRec] = useState(false),
    [encoding, setEncoding] = useState(false),
    [lastWav, setLastWav] = useState<SavedWav | null>(null),
    [wavOpen, setWavOpen] = useState(false),
    [recordingsOpen, setRecordingsOpen] = useState(false),
    [hasSavedWav, setHasSavedWav] = useState(false),
    [wavStorage, setWavStorage] = useState<'saving' | 'saved' | 'unavailable'>('unavailable');
  const [recordingFormat, setRecordingFormat] = useState<WavPrecision>(() => {
    try {
      const value = localStorage.getItem('chromaforge.recording-format');
      return value === 'pcm24' || value === 'float32' ? value : 'pcm16';
    } catch {
      return 'pcm16';
    }
  });
  function changeRecordingFormat(value: WavPrecision) {
    setRecordingFormat(value);
    try {
      localStorage.setItem('chromaforge.recording-format', value);
    } catch {
      notify('Recording format selected for this tab.');
    }
  }
  const [previewWavFirst, setPreviewWavFirst] = useState(() => {
    try {
      return localStorage.getItem(WAV_DOWNLOAD_SETTING) === 'preview';
    } catch {
      return false;
    }
  });
  const previewWavFirstRef = useRef(previewWavFirst);
  function applyWavDownloadSetting(preview: boolean) {
    previewWavFirstRef.current = preview;
    setPreviewWavFirst(preview);
  }
  function changeWavDownloadSetting(preview: boolean) {
    applyWavDownloadSetting(preview);
    try {
      localStorage.setItem(WAV_DOWNLOAD_SETTING, preview ? 'preview' : 'automatic');
    } catch {
      notify('WAV download preference selected for this tab.');
    }
  }
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === WAV_DOWNLOAD_SETTING || event.key === null))
        applyWavDownloadSetting(event.newValue === 'preview');
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const [wavProblem, setWavProblem] = useState('');
  const wavRevision = useRef(0);
  const captureContext = useRef<{ source: RecordingSource; project: string; time: number } | null>(null);
  const writingWav = useRef(0);
  useEffect(() => {
    let active = true, sequence = 0;
    const refresh = () => {
      const index = ++sequence;
      void listRecordings().then(entries => {
        if (!active || index !== sequence) return;
        setHasSavedWav(entries.length > 0);
        if (wavRevision.current === 0 && entries.length) setWavStorage('saved');
        setLastWav(current => {
          if (!current?.id) return current;
          const entry = entries.find(row => row.id === current.id);
          return entry ? (current.name === entry.name ? current : { ...current, name: entry.name }) : null;
        });
      }, error => {
        if (active && index === sequence && wavRevision.current === 0) setWavProblem(errorText(error));
      });
    };
    refresh();
    const unsubscribe = watchRecordings(refresh);
    return () => { active = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    // Reopen durable takes from IndexedDB. Retain only an open or unsaved recording in memory.
    if (!wavOpen && lastWav?.id) setLastWav(null);
  }, [wavOpen, lastWav?.id]);
  const wavButton = useRef<HTMLButtonElement>(null);
  const commandOrigin = useRef<HTMLElement | null>(null);
  const finishedTakeOrigins = useRef(new WeakMap<Blob, HTMLElement>());
  function closeWav() {
    const origin = lastWav && finishedTakeOrigins.current.get(lastWav.blob);
    if (lastWav) finishedTakeOrigins.current.delete(lastWav.blob);
    setWavOpen(false);
    requestAnimationFrame(() => {
      if (document.querySelector('dialog[open]')) return;
      if (origin?.isConnected) origin.focus({ preventScroll: true });
      else if (document.activeElement === document.body)
        wavButton.current?.focus({ preventScroll: true });
    });
  }
  const previousArpEnabled = useRef(arp.enabled);
  useEffect(() => {
    if (previousArpEnabled.current !== arp.enabled) {
      previousArpEnabled.current = arp.enabled;
      setResetKey((value) => value + 1);
    }
  }, [arp.enabled]);
  const [name, setName] = useState(i.initialSession?.project.name || 'Untitled session'),
    [sessionId, setSessionId] = useState(() => i.initialSession?.id || initialDraftSessionId()),
    [sessions, setSessions] = useState<SessionEntry[]>([]);
  const [controller, setController] = useState<KeyboardSettings>(
    () => i.initialSession?.project.controller ?? defaultControllerSettings(),
  );
  const liveMidiDevice = useSyncExternalStore(i.liveDevices.subscribe, i.liveDevices.getSnapshot)?.id;
  const [devicePrograms, setDevicePrograms] = useState<MidiDeviceProgram[]>(() => i.initialSession?.project.midiDevices ?? []);
  const [fallbackGrooves, setGrooves] = useState<Groove[]>(() => i.initialSession?.project.grooves ?? []);
  const [shelf, setShelf] = useState<Patch[]>(() => {
    try {
      return hasLargeUserShelf() ? [] : loadUserPresets();
    } catch (e) {
      i.startupMessage = errorText(e);
      return [];
    }
  });
  const [notice, setNotice] = useState(i.startupMessage);
  useEffect(() => {
    let live = true;
    try {
      if (hasLargeUserShelf()) void readUserShelf().then(
        (items) => { if (live) setShelf(items); },
        (e) => { if (live) setNotice(errorText(e)); },
      );
    } catch (e) { setNotice(errorText(e)); }
    return () => { live = false; };
  }, []);
  const [learnOpen, setLearnOpen] = useState(false);
  const [handbookQuery, setHandbookQuery] = useState('');
  const [lessonQuery, setLessonQuery] = useState('');
  const guideOrigin = useRef<HTMLElement | null>(null);
  const changeLessonLibrary = useCallback((open: boolean, origin?: HTMLElement) => {
    if (open && origin) guideOrigin.current = origin;
    setLearnOpen(open);
  }, []);
  function openHelp(query = '', origin?: HTMLElement | null) {
    if (origin) guideOrigin.current = origin;
    setLearnOpen(false);
    setHandbookQuery(query);
    setPanel('handbook');
  }
  function openLessons(query = '', origin?: HTMLElement | null) {
    if (origin) guideOrigin.current = origin;
    setPanel(null);
    setLessonQuery(query);
    setLearnOpen(true);
  }
  const [learnHost, setLearnHost] = useState<HTMLDivElement | null>(null);
  const [exportEffectTarget, setExportEffectTarget] = useState<'rack' | { trackId: string } | null>(null);
  const clearExportEffectTarget = useCallback(() => setExportEffectTarget(null), []);
  const [studioSection, setStudioSection] = useState<'session' | 'arrange' | 'mixer'>('session');
  const [history] = useState(
    () =>
      new ArrangementHistory(
        i.initialSession?.project.studio ?? emptyStudio(),
        i.initialSession?.project.timeline ?? emptyTimeline(loop.phrase.bpm),
      ),
  );
  const { studio, timeline } = useSyncExternalStore(
    history.subscribe,
    history.getSnapshot,
  );
  const { setStudio } = history;
  const grooves = studio.grooves ?? fallbackGrooves;
  const setProjectGrooves = useCallback((next: Groove[]) => {
    const state = history.getSnapshot().studio;
    if (state.grooves === undefined) setGrooves(next);
    else setStudio(withStudioGrooves(state, next));
  }, [history, setStudio]);
  const [songClipboard, setSongClipboard] = useState<SongClipboard | null>(null);
  const [studioExportBusy, setStudioExportBusy] = useState(false);
  const [consolidating, setConsolidating] = useState(false);
  const [studioFreezeBusy, setStudioFreezeBusy] = useState(false);
  const timelineControls = useRef<TimelineControls>(null);
  const [timelineFocus, setTimelineFocus] = useState(0);
  const [takeBusy, setTakeBusy] = useState(false),
    [timelinePlaying, setTimelinePlaying] = useState(false);
  const [editingClip, setEditingClip] = useState<{
    trackId: string;
    sceneId: string;
    original: Phrase;
  } | null>(null);
  const [player] = useState(() => new StudioPlayback(i.audio, false, i.midi.output.clock,i.midi.output.studio));
  useEffect(() => {
    try { player.setSession(studio); }
    catch (error) {
      // The document edit remains in history so it can be undone. An audio
      // allocation failure must not escape a React effect and close the app.
      try { player.stop(); } catch { /* Preserve the original setup error. */ }
      clearTimeout(toastTimer.current);
      setNotice('Studio processing could not be updated. Undo the edit or reduce the effect graph, then restart playback. ' + errorText(error));
    }
  }, [player, studio]);
  useEffect(() => {
    try { player.setTimeline(timeline); }
    catch (error) {
      try { player.stop(); } catch { /* Preserve the original setup error. */ }
      clearTimeout(toastTimer.current);
      setNotice('Timeline processing could not be updated. Undo the edit or reduce the effect graph, then restart playback. ' + errorText(error));
    }
  }, [player, timeline]);
  useEffect(() => {
    player.setTempo(loop.phrase.bpm);
  }, [player, loop.phrase.bpm]);
  useEffect(() => () => {
    liveTrackRack(i.audio, player).stop();
    player.dispose();
  }, [i.audio, player]);
  const [tele, setTele] = useState({ peak: 0, notes: new Set<number>(), count: 0 });
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notify = useCallback((s: string) => {
    clearTimeout(toastTimer.current);
    setNotice(s);
    toastTimer.current = setTimeout(() => setNotice(''), 5500);
  }, []);
  const studioStage = focused && view === 'studio';
  useEffect(() => {
    if (!studioStage) return;
    let unsubscribe: (() => void) | undefined;
    const refreshStage = () => {
      if (document.hidden) {
        unsubscribe?.();
        unsubscribe = undefined;
      } else {
        unsubscribe ??= player.watchStage();
      }
    };
    refreshStage();
    document.addEventListener('visibilitychange', refreshStage);
    return () => {
      document.removeEventListener('visibilitychange', refreshStage);
      unsubscribe?.();
    };
  }, [studioStage, player]);
  const readVisuals = useCallback(() => {
    const live = i.audio.getVisuals();
    if (!studioStage) return live;
    return {...live, voices: [...live.voices, ...player.stageVoices(live.time)].slice(0, 16)};
  }, [i, player, studioStage]);
  const refresh = useCallback(() => {
    try {
      setSessions(listSessions());
    } catch (e) {
      notify('Could not read saved sessions. ' + errorText(e));
    }
  }, [notify]);
  const pack = () =>
    makeProject(
      name.trim() || 'Untitled session',
      i.getPatch(),
      i.loop.save(),
      i.midi.exportSettings(),
      controller,
      studio,
      { order: arp.order, division: arp.division, octaves: arp.octaves, gate: arp.gate },
      timeline,
      grooves,
      devicePrograms,
      liveMidiDevice,
    );
  const [baseline, setBaseline] = useState(() => serializeProject(pack()));
  const draftKey = useMemo(
    () => ({}),
    [
      name,
      patch,
      controller,
      studio,
      timeline,
      grooves,
      devicePrograms,
      liveMidiDevice,
      loop.phrase,
      loop.pending,
      midi.bindings,
      midi.mpe,
      midi.channel,
      midi.selectedId,
      arp.order,
      arp.division,
      arp.octaves,
      arp.gate,
    ],
  );
  const drafts = useDraftRecovery({
    sessionId,
    baseline,
    pack,
    changeKey: draftKey,
    onRecover: (p, id) => {
      restore(p, id);
      setBaseline('');
      notify('Draft restored. Save project to update the named save.');
    },
  });
  const saveWav = useCallback((take: SavedWav, revision: number) => {
    const context = captureContext.current;
    if (!context || writingWav.current === revision) return;
    writingWav.current = revision;
    setWavStorage('saving');
    setWavProblem('');
    void storeLastWav(take, context.source, context.project, context.time).then(entry => {
      if (revision !== wavRevision.current) return;
      setLastWav({ ...take, id: entry.id });
      setHasSavedWav(true);
      setWavStorage('saved');
    }, error => {
      if (revision !== wavRevision.current) return;
      setWavStorage('unavailable');
      setWavProblem(wavStorageError(error));
    }).finally(() => {
      if (writingWav.current === revision) writingWav.current = 0;
    });
  }, []);
  const presentWav = useCallback(
    (blob: Blob, filename: string, source: RecordingSource, requestDownload?: boolean) => {
      const take = { blob, name: filename };
      const revision = ++wavRevision.current;
      captureContext.current = {
        source,
        project: name,
        time: Math.max(Date.now(), (captureContext.current?.time ?? 0) + 0.001),
      };
      setLastWav(take);
      setWavOpen(true);
      saveWav(take, revision);
      if (requestDownload ?? !previewWavFirstRef.current) {
        try {
          download(blob, filename);
        } catch {
          notify('Automatic download could not start. Use the recording window to save your file.');
        }
      }
    },
    [name, notify, saveWav],
  );
  async function openLastWav() {
    if (lastWav && !lastWav.id) { setWavOpen(true); return; }
    const revision = wavRevision.current;
    try {
      const take = await loadLastWav();
      if (revision !== wavRevision.current) return;
      if (!take) { notify('The latest WAV could not be read. Open Recordings to check other takes.'); return; }
      setLastWav(take);
      setWavStorage('saved');
      setWavProblem('');
      setWavOpen(true);
    } catch (error) { notify(errorText(error)); }
  }
  const finishCapture = useCallback(
    (blob: Blob, requestDownload?: boolean) => {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      presentWav(blob, fileStem(name) + '-' + stamp + '.wav', 'Live performance', requestDownload);
      reportLearnAction('wav-exported');
    },
    [name, presentWav],
  );
  const start = useCallback(async () => {
    setStarting(true);
    try {
      await i.audio.start();
      setAudio(i.audio.state);
      if (i.audio.state !== 'running')
        throw Error('Audio is suspended. Select Resume audio to try again.');
      reportLearnAction('audio-ready');
    } catch (e) {
      setAudio(i.audio.state);
      notify('Audio could not start. ' + errorText(e));
      throw e;
    } finally {
      setStarting(false);
    }
  }, [i, notify]);
  useEffect(() => {
    i.audio.onError = (message) => notify(message);
    i.audio.onStateChange = () => {
      setAudio(i.audio.state);
      setRec(i.audio.recording);
      setBankState(i.audio.recordedSoundState);
      setBankMessage(i.audio.recordedSoundMessage);
      if (i.audio.state !== 'running' && i.audio.state !== 'starting') {
        i.panic();
        setResetKey((v) => v + 1);
      }
    };
    return () => {
      i.audio.onStateChange = undefined;
      i.audio.onError = undefined;
    };
  }, [i, notify]);
  useEffect(() => {
    i.audio.onRecordingLimit = (blob) => {
      setRec(false);
      finishCapture(blob, false);
      notify('Recording limit reached. Your WAV is ready to preview and download.');
    };
    return () => {
      i.audio.onRecordingLimit = undefined;
    };
  }, [i, notify, finishCapture]);
  useEffect(() => {
    if (audio !== 'running') {
      setTele({ peak: 0, notes: new Set(), count: 0 });
      return;
    }
    const timer = setInterval(() => {
      const v = i.audio.getVisuals();
      const notes = new Set(
        v.voices.filter((voice) => voice.level > 0.015).map((voice) => voice.note),
      );
      const peak = view === 'timeline' || view === 'studio' ? 0 : Math.round(v.peak * 100) / 100;
      setTele((prev) =>
        prev.count === v.voices.length &&
        prev.peak === peak &&
        prev.notes.size === notes.size &&
        [...notes].every((n) => prev.notes.has(n))
          ? prev
          : { peak, notes, count: v.voices.length },
      );
    }, 85);
    return () => clearInterval(timer);
  }, [audio, i, view]);
  useEffect(() => {
    if (panel === 'projects') refresh();
  }, [panel, refresh]);
  useEffect(() => {
    const fn = () => setFocused(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', fn);
    return () => document.removeEventListener('fullscreenchange', fn);
  }, []);
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
        if (focused) setFocused(false);
        else {
          i.panic();
          setResetKey((v) => v + 1);
          notify('All sound stopped.');
        }
      }
    };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [i, focused, notify]);
  useEffect(() => {
    if (midi.status === 'connected') reportLearnAction('midi-connected');
  }, [midi.status]);
  useEffect(() => {
    if (midi.received) reportLearnAction('midi-message');
  }, [midi.received, midi.lastActivity]);
  const previousMode = useRef(loop.mode);
  useEffect(() => {
    if (loop.mode === 'playing') reportLearnAction('loop-played');
    if (
      ['recording', 'overdubbing'].includes(previousMode.current) &&
      !['recording', 'overdubbing'].includes(loop.mode) &&
      loop.phrase.layers.length
    )
      reportLearnAction('loop-recorded');
    previousMode.current = loop.mode;
  }, [loop.mode, loop.phrase.layers.length]);
  const navigateLearn = (destination: LearnDestination) => {
    setLearnOpen(false);
    if (destination === 'recordings') {
      setRecordingsOpen(true);
      return;
    }
    if (destination === 'midi-song') {
      openSongImport();
      return;
    }
    if (destination === 'midi') {
      reportLearnAction('midi-opened');
      setPanel('midi');
      return;
    }
    if (destination === 'projects' || destination === 'presets') {
      setPanel(destination);
      return;
    }
    setPanel(null);
    if (takeBusy && destination !== 'timeline') {
      notify('Finish or cancel the take before leaving Timeline.');
      return;
    }
    if (destination === 'timeline') {
      setView('timeline');
      setTimelineFocus((n) => n + 1);
    } else if (destination === 'song-export') {
      setView('studio');
      setStudioSection('arrange');
    } else if (destination === 'session' || destination === 'arrange' || destination === 'mixer') {
      setView('studio');
      setStudioSection(destination);
    } else setView(destination === 'design' ? 'design' : 'perform');
    requestAnimationFrame(() => {
      const region = document.getElementById(destination === 'pattern' ? 'clip-sources' : 'learn-' + destination);
      if (destination === 'pattern' && region instanceof HTMLDetailsElement) {
        region.open = true;
        region.querySelector('summary')?.focus({ preventScroll: true });
      }
      if (destination === 'song-export' && region instanceof HTMLDetailsElement) region.open = true;
      if (destination === 'piano-roll') {
        const details = region?.querySelector('details');
        if (details) details.open = true;
      }
      region?.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  };
  async function full() {
    if (takeBusy) {
      notify('Finish or cancel the take before entering fullscreen.');
      return;
    }
    if (focused) {
      setFocused(false);
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      return;
    }
    setFocused(true);
    try {
      await document.documentElement.requestFullscreen();
    } catch {
      /* Focus layout also works inside embeds. */
    }
  }
  function choose(p: Patch) {
    i.audio.stopAudition();
    i.select(p);
    reportLearnAction('preset-selected');
    if (p.recordedBank === 'steel-session') reportLearnAction('recorded-bank-selected');
    setResetKey((v) => v + 1);
  }
  const library = useMemo(() => [...FACTORY_PRESETS, ...shelf], [shelf]),
    cursor = useMemo(() => Math.max(0, library.findIndex((p) => p.id === patch.id)), [library, patch.id]);
  async function capture(returnFocus?: HTMLElement | null) {
    if (encoding || starting) return;
    try {
      if (i.audio.recording) {
        setEncoding(true);
        const blob = await i.audio.stopRecording();
        if (returnFocus) finishedTakeOrigins.current.set(blob, returnFocus);
        setRec(false);
        finishCapture(blob);
      } else {
        if (i.audio.state !== 'running') await start();
        i.audio.startRecording(recordingFormat);
        reportLearnAction('wav-started');
        setRec(true);
        notify('Recording stereo output. Select Finish WAV when you’re done.');
      }
    } catch (e) {
      setRec(i.audio.recording);
      notify('Recording failed. ' + errorText(e));
    } finally {
      setEncoding(false);
    }
  }
  const savingProject = useRef(false),
    sessionGeneration = useRef(0);
  const bounceSource = useRef(studio);
  bounceSource.current = studio;
  const renderGeneration = sessionGeneration.current;
  async function addConsolidatedRange(request: ConsolidateRequest) {
    const check = () => {
      request.signal.throwIfAborted();
      const current = history.getSnapshot();
      if (sessionGeneration.current !== renderGeneration || current.studio !== studio ||
          current.timeline !== timeline || i.loop.getSnapshot().phrase.bpm !== loop.phrase.bpm)
        throw Error('The song changed. Choose its range and tracks again.');
    };
    check();
    const { consolidateRange } = await import('./studio/consolidateRange');
    return consolidateRange(studio, timeline, loop.phrase.bpm, request,
      (options) => player.renderArrangement(options), check, (next) => {
        check();
        history.setTimeline(next);
      });
  }
  async function addBouncedTrack(request: BounceRequest) {
    const source = studio.tracks.find((track) => track.id === request.trackId);
    if (!source) throw Error('Choose an existing Studio track.');
    const check = () => {
      request.signal.throwIfAborted();
      if (
        sessionGeneration.current !== renderGeneration ||
        bounceSource.current !== studio ||
        i.loop.getSnapshot().phrase.bpm !== loop.phrase.bpm
      )
        throw Error('The project or its arrangement changed. Select the track and bounce again.');
    };
    check();
    const { bounceToTimeline } = await import('./studio/bounceToTimeline');
    return bounceToTimeline(timeline, source, request, (options) => player.renderArrangement(options), check, (next) => {
      history.setTimeline((current) => {
        check();
        if (current !== timeline) throw Error('The Timeline changed. Select the track and bounce again.');
        return next;
      });
    });
  }
  async function save(copy = false) {
    if (savingProject.current) return false;
    if (takeBusy) {
      notify('Finish the take before saving the project.');
      return false;
    }
    savingProject.current = true;
    const generation = sessionGeneration.current;
    try {
      const id = copy ? newId() : sessionId;
      const project = pack();
      const committedJSON = serializeProject(project);
      const assets = collectProjectAudio(project);
      if (assets.length) {
        const { checkProjectAssets } = await import('./timeline/assets');
        await checkProjectAssets(assets);
      }
      await storeSessionAsync(project, id, () => generation === sessionGeneration.current);
      if (project.timeline.tracks.some(track => track.takes.some(take => take.id.startsWith('input-take-')))) {
        void import('./timeline/recordingReceipts')
          .then(module => module.acknowledgeSavedInputGroups(project.timeline)).catch(() => {});
      }
      if (generation !== sessionGeneration.current) {
        refresh();
        return true;
      }
      try {
        await drafts.saved(sessionId, committedJSON);
      } catch {
        /* The named save is already committed. */
      }
      if (generation !== sessionGeneration.current) {
        refresh();
        return true;
      }
      setBaseline(committedJSON);
      setSessionId(id);
      refresh();
      reportLearnAction('project-saved');
      notify('Project saved on this device.');
      return true;
    } catch (e) {
      notify('Save failed. ' + errorText(e) + ' Export a project bundle to keep a copy.');
      return false;
    } finally {
      savingProject.current = false;
    }
  }
  async function saveCaptureBackup() {
    try {
      const p = pack();
      await storeSessionAsync(
        { ...p, name: p.name.slice(0, 78) + ' · before capture' },
        newId(),
        () => false,
      );
      refresh();
      return true;
    } catch (e) {
      notify('Could not back up the current session. ' + errorText(e));
      return false;
    }
  }
  function restore(p: Project, id: string) {
    liveTrackRack(i.audio, player).stop();
    i.midi.output.studio.disarmAll();
    sessionGeneration.current++;
    drafts.beforeReplace();
    i.restore(p);
    setResetKey((v) => v + 1);
    setName(p.name);
    setController(p.controller);
    setGrooves(p.grooves ?? []);
    setDevicePrograms(p.midiDevices ?? []);
    history.restore(p.studio, p.timeline);
    setSongClipboard(null);
    timelineControls.current?.stop();
    setEditingClip(null);
    setBaseline(exportProject(p));
    setSessionId(id);
    setPanel(null);
  }
  async function projectOut() {
    try {
      download(await projectJSONFile(pack()), fileStem(name) + '.chromaforge.json');
      reportLearnAction('project-exported');
      notify('Project JSON exported.');
    } catch (e) {
      notify('Export failed. ' + errorText(e));
    }
  }
  async function bundleOut(options: PackageTransferOptions) {
    const { exportProjectPackage } = await import('./timeline/package');
    const p = pack();
    const blob = await exportProjectPackage(p, options);
    if (options.signal?.aborted) return;
    download(blob, fileStem(p.name) + '.chromaforge');
    reportLearnAction('project-exported');
    notify('Project bundle exported with audio.');
  }
  async function openSaved(id: string) {
    let recoveryMessage = '';
    const p = await readSessionAsync(id, (message) => {
      recoveryMessage = message;
    });
    const assets = collectProjectAudio(p);
    if (assets.length) {
      const { checkProjectAssets } = await import('./timeline/assets');
      await checkProjectAssets(assets);
    }
    restore(p, id);
    try {
      rememberSession(id);
      notify(recoveryMessage || 'Saved project opened.');
    } catch (e) {
      notify('Project opened. Could not remember it for next time. ' + errorText(e));
    }
  }
  function newSession() {
    const p = makeProject(
      'Untitled session',
      FACTORY_PRESETS[0],
      emptyPhrase(),
      i.midi.exportSettings(),
    );
    restore(p, newId());
    try {
      rememberSession(null);
      notify('New session started.');
    } catch (e) {
      notify('New session started. Could not remember it for next time. ' + errorText(e));
    }
  }
  const studioMode = useSyncExternalStore(player.subscribe, () => player.getSnapshot().mode);
  const [songImportRequest, setSongImportRequest] = useState(0);
  const demoOrigin = useRef<{
    view: typeof view;
    section: typeof studioSection;
    focus: HTMLElement | null;
  } | null>(null);
  const [exampleRequestId, setExampleRequestId] = useState<string>();
  const [importReport, setImportReport] = useState<{ tracks: Set<string>; notes: string[] } | null>(
    null,
  );
  const songRequestOpened = useCallback(() => setSongImportRequest(0), []);
  const samplePreviewOwner = useRef(Symbol('sample editor'));
  const startAudition = useCallback((p: Patch) => i.audio.audition(p, recordedAudition(p)), [i]);
  const endAudition = useCallback(() => i.audio.stopAudition(), [i]);
  const subscribeToPanic = useCallback((handler: () => void) => i.audio.onPanic(handler), [i]);
  useEffect(() => {
    if (studioMode === 'arrangement') reportLearnAction('studio-arrangement-played');
  }, [studioMode]);
  function applyMidiSong(result: MidiSongImportResult) {
    if (locked) throw new Error(locked);
    liveTrackRack(i.audio, player).stop();
    const bpm = i.loop.getSnapshot().phrase.bpm;
    player.stop();
    i.audio.stopAudition();
    if (i.loop.getSnapshot().mode !== 'stopped') i.loop.stop();
    setEditingClip(null);
    setStudio(result.studio, { before: bpm, after: result.bpm });
    setSongClipboard(null);
    setImportReport({
      tracks: new Set(result.studio.tracks.map((t) => t.id)),
      notes: result.warnings,
    });
    i.loop.setTempo(result.bpm);
    demoOrigin.current = null;
    setStudioSection('arrange');
    notify(result.name + ' is ready. Choose Play arrangement to hear it.');
  }
  function historyStep(scope: EditScope, direction: HistoryDirection) {
    const target = history.target(scope, direction);
    if (!target) return;
    const reason =
      target === 'song'
        ? songTimeLock
        : scope === 'studio'
          ? locked
          : undefined;
    if (reason) {
      notify(reason);
      return;
    }
    if (target === 'song') {
      player.stop();
      player.rangeAudition.stop();
      timelineControls.current?.stop();
    }
    const step = history.move(
      scope,
      direction,
      i.loop.getSnapshot().phrase.bpm,
    );
    if (step?.tempo !== undefined) {
      player.stop();
      i.loop.setTempo(step.tempo);
    }
    if (step?.song && direction === 'undo')
      reportLearnAction('song-time-undone');
    if (step?.song) return 'song' as const;
  }
  function canStep(scope: EditScope, direction: HistoryDirection) {
    const target = history.target(scope, direction);
    return !!target && !(target === 'song' && songTimeLock);
  }
  function openSongImport(exampleId?: string) {
    if (takeBusy) {
      notify('Finish or cancel the Timeline take before browsing songs.');
      return;
    }
    setFocused(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    demoOrigin.current = typeof exampleId === 'string' ? {
      view, section: studioSection,
      focus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    } : null;
    setExampleRequestId(typeof exampleId === 'string' ? exampleId : undefined);
    setView('studio');
    setStudioSection('session');
    setSongImportRequest((n) => n + 1);
  }

  function dismissSongBrowser() {
    const origin = demoOrigin.current;
    if (!origin) return false;
    demoOrigin.current = null;
    setView(origin.view);
    setStudioSection(origin.section);
    requestAnimationFrame(() => {
      const target = origin.focus?.isConnected && origin.focus !== document.body
        ? origin.focus : document.querySelector<HTMLButtonElement>('.demo-launcher');
      target?.focus({ preventScroll: true });
    });
    return true;
  }

  function editStudioPhrase(
    clipPatch: Patch,
    clipPhrase: Phrase,
    trackId: string,
    sceneId: string,
  ) {
    const current = i.loop.getSnapshot();
    if (
      i.audio.recording ||
      ['count-in', 'recording', 'armed', 'overdubbing'].includes(current.mode)
    ) {
      notify('Finish recording before opening a clip.');
      return;
    }
    if (
      current.phrase.layers.length &&
      JSON.stringify(i.loop.save()) !== JSON.stringify(clipPhrase) &&
      !window.confirm(
        'Replace the working phrase in the looper with this Studio clip? The clip in Studio stays available.',
      )
    )
      return;
    player.stop();
    choose(clipPatch);
    i.loop.load({ ...clipPhrase, bpm: current.phrase.bpm });
    setEditingClip({ trackId, sceneId, original: clipPhrase });
    navigateLearn('piano-roll');
  }
  function writeStudioClip() {
    if (!editingClip) return;
    const { sceneId, trackId } = editingClip;
    const track = studio.tracks.find((t) => t.id === trackId);
    if (!track || track.kind !== 'synth' || !studio.scenes.some((s) => s.id === sceneId)) {
      notify('The original slot is gone. Choose a Studio slot to copy this phrase.');
      setEditingClip(null);
      return;
    }
    const clip = track.clips[sceneId];
    if (
      (!clip ||
        clip.kind !== 'synth' ||
        JSON.stringify(clip.phrase) !== JSON.stringify(editingClip.original)) &&
      !window.confirm('The Studio slot changed while editing. Replace its current notes?')
    )
      return;
    const phrase = i.loop.save();
    if (!phrase.layers.length) {
      notify('Add notes to the working phrase first.');
      return;
    }
    setStudio({
      ...studio,
      tracks: studio.tracks.map((t) =>
        t.id !== trackId
          ? t
          : { ...t, clips: { ...t.clips, [sceneId]: { kind: 'synth', phrase,
            ...(t.clips[sceneId]?.launch ? { launch: t.clips[sceneId].launch } : {}),
            ...(t.clips[sceneId]?.groove ? { groove: t.clips[sceneId].groove } : {}),
          } } },
      ),
    });
    setEditingClip(null);
    setView('studio');
    setStudioSection('session');
    if (JSON.stringify(phrase) !== JSON.stringify(editingClip.original))
      reportLearnAction('studio-clip-written');
    notify('Edited notes and automation saved to the Studio clip.');
  }
  const preparingAudio = starting || audio === 'starting',
    ready = audio === 'running',
    mode = loop.mode as string,
    isPlaying = mode !== 'stopped' && mode !== 'idle';
  const hasStudioArrangement = arrangementEndBeat(studio) > 0 || linkedTimelineSeconds(timeline) > 0;
  async function transport() {
    try {
      if (view === 'timeline' && !focused) {
        await timelineControls.current?.toggle();
        return;
      }
      if (view === 'studio') {
        if (studioMode !== 'stopped') player.stop();
        else if (studio.tracks.length || hasStudioArrangement) {
          await start();
          if (hasStudioArrangement) await player.playArrangement();
          else await player.launchScene(studio.scenes[0].id);
        } else notify('Load a demo or add a Studio track first.');
        return;
      }
      if (isPlaying) i.loop.stop();
      else {
        await start();
        i.loop.play();
      }
    } catch (e) {
      notify(errorText(e));
    }
  }
  const studioTop = view === 'studio';
  const linearTop = view === 'timeline' && !focused;
  const playingTop = linearTop ? timelinePlaying : studioTop ? studioMode !== 'stopped' : isPlaying;
  const audibleBpm = useSyncExternalStore(player.subscribe, () => player.getSnapshot().currentBpm);
  const mappedStudioTempo = studioTop && studioMode !== 'scene' && !!studio.conductor?.tempo.length;
  const effectiveTempo = linearTop
    ? timeline.tempo[0].bpm
    : mappedStudioTempo
      ? Number(
          (studioMode === 'arrangement' && audibleBpm
            ? audibleBpm
            : studio.conductor!.tempo[0].bpm
          ).toFixed(3),
        )
      : loop.phrase.bpm;
  const minTempo = linearTop ? 20 : mappedStudioTempo ? CONDUCTOR_LIMITS.minBpm : 30;
  const maxTempo = linearTop ? 400 : mappedStudioTempo ? CONDUCTOR_LIMITS.maxBpm : 300;
  const tempoLocked = takeBusy || (mappedStudioTempo && studioMode === 'arrangement');
  const taps = useRef<number[]>([]);
  function changeTempo(value: number) {
    const min = minTempo,
      max = maxTempo;
    if (!Number.isFinite(value) || value < min || value > max) {
      notify('Choose a tempo from ' + min + ' to ' + max + ' BPM.');
      return false;
    }
    try {
      if (mappedStudioTempo && studio.conductor) {
        if (tempoLocked) return false;
        const tempo = studio.conductor.tempo.map((m, index) =>
          index === 0 ? { ...m, bpm: value } : m,
        );
        setStudio({ ...studio, conductor: { ...studio.conductor, tempo } });
      } else if (linearTop) {
        const next = changeTempoPoint(timeline, 0, { ...timeline.tempo[0], bpm: value });
        timelineControls.current?.stop();
        history.setTimeline(next);
      } else {
        const sync =
          !timeline.tracks.length &&
          timeline.tempo.length === 1 &&
          timeline.tempo[0].bpm === loop.phrase.bpm;
        const next = sync ? changeTempoPoint(timeline, 0, { ...timeline.tempo[0], bpm: value }) : null;
        i.loop.setTempo(value);
        if (next) history.setTimeline(next);
      }
      return true;
    } catch (e) {
      notify(errorText(e));
      return false;
    }
  }
  function tapTempo() {
    const now = performance.now();
    const row = taps.current;
    if (row.length && (now - row[row.length - 1] > 2000 || now - row[row.length - 1] < 140))
      row.length = 0;
    row.push(now);
    if (row.length > 6) row.shift();
    if (row.length === 1) {
      notify('Tap again on the next beat.');
      return;
    }
    const differences = row
      .slice(1)
      .map((v, i) => v - row[i])
      .sort((a, b) => a - b);
    const middle = Math.floor(differences.length / 2);
    const interval =
      differences.length % 2
        ? differences[middle]
        : (differences[middle - 1] + differences[middle]) / 2;
    changeTempo(
      Math.max(linearTop ? 20 : 30, Math.min(linearTop ? 400 : 300, Math.round(60000 / interval))),
    );
  }
  const playLabel = linearTop
    ? timelinePlaying
      ? 'Pause audio timeline'
      : 'Start audio timeline'
    : studioTop
      ? playingTop
        ? 'Stop Studio playback'
        : hasStudioArrangement
          ? 'Play Studio arrangement'
          : 'Play Studio scene'
      : playingTop
        ? 'Stop phrase playback'
        : 'Play phrase';
  const stopAll = () => {
    i.panic();
    setResetKey((v) => v + 1);
    notify('All sound stopped.');
  };
  const locked = takeBusy
    ? 'Finish or cancel the Timeline take first.'
    : rec || encoding
      ? 'Finish the WAV recording first.'
      : ['count-in', 'armed', 'recording', 'overdubbing'].includes(mode)
        ? 'Stop phrase recording first.'
        : undefined;
  const sceneCaptureMode = useSyncExternalStore(
    player.sceneCapture.subscribe,
    () => player.sceneCapture.getSnapshot().mode,
  );
  const songTimeLock =
    locked ??
    (sceneCaptureMode !== 'idle'
      ? 'Finish or discard the scene capture first.'
      : studioExportBusy
        ? 'Finish or cancel the song export first.'
        : studioFreezeBusy
          ? 'Finish or cancel the track freeze first.'
          : consolidating ? 'Finish or cancel the range consolidation first.' : undefined);
  const clockLock = useRef(locked);
  clockLock.current = locked ?? (panel === 'projects' ? 'Close the project desk before starting external transport.' : undefined);
  useEffect(() => i.midi.inputClock.bind(command => {
    if (clockLock.current && command.kind !== 'stop') throw Error(clockLock.current);
    return player.receiveMidiTransport(command);
  }), [i, player]);
  const audioModal = wavOpen && !!lastWav || recordingsOpen;
  const operations = useRef({ save, locked, takeBusy, panel, learnOpen, wavOpen: audioModal });
  operations.current = { save, locked, takeBusy, panel, learnOpen, wavOpen: audioModal };
  useEffect(() => {
    const openCommands = () => {
      const current = operations.current;
      if (!current.panel && !current.learnOpen && !current.wavOpen && !current.takeBusy) {
        commandOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setPanel('commands');
      }
    };
    const key = (e: KeyboardEvent) => {
      const current = operations.current;
      if (workspaceShortcut(e, 'KeyS')) {
        e.preventDefault();
        if (current.panel || current.learnOpen || current.wavOpen) return;
        if (current.takeBusy) {
          notify('Finish the take before saving.');
          return;
        }
        void current.save();
      }
      if (workspaceShortcut(e, 'KeyK')) {
        e.preventDefault();
        openCommands();
      }
    };
    window.addEventListener('keydown', key);
    if (takeStartupCommand()) openCommands();
    return () => window.removeEventListener('keydown', key);
  }, [notify, takeStartupCommand]);
  const shortcuts: WorkspaceAction[] = [
    ...(!ready && !preparingAudio && !takeBusy ? [{
      label: audio === 'suspended' || audio === 'interrupted' ? 'Resume audio' : 'Start audio',
      scope: 'Performance',
      keywords: 'enable sound engine play hear',
      run: () => { void start().catch(() => {}); },
    }] : []),
    ...(!encoding && !starting && !takeBusy ? [{
      label: rec ? 'Finish WAV' : 'Record WAV',
      scope: 'Recording',
      keywords: rec ? 'stop recording download stereo performance' : 'start capture stereo performance',
      run: () => { void capture(commandOrigin.current); },
    }] : []),
    {
      label: 'Focus playable keys',
      scope: 'Performance',
      keywords: 'jump piano pads keyboard play note focus',
      run: () => {
        if (!document.getElementById('performance-keys')) setView('perform');
        requestAnimationFrame(() => {
          const key = document.querySelector<HTMLButtonElement>(
            '#performance-keys button[data-pitch], #performance-keys button[data-pad]',
          );
          const disclosure = key?.closest('details');
          if (disclosure) disclosure.open = true;
          key?.focus();
        });
      },
    },
    { label: 'Open recordings', scope: 'Project', keywords: 'WAV history takes previews downloads exports recordings', run: () => setRecordingsOpen(true) },
    {
      label: 'Play the instrument',
      scope: 'Performance',
      keywords: 'keys keyboard pads color xy perform',
      run: () => setView('perform'),
    },
    {
      label: 'Browse sounds',
      scope: 'Presets',
      keywords: 'presets filter preview library sounds',
      run: () => setPanel('presets'),
    },
    {
      label: 'Design a sound',
      scope: 'Sound design',
      keywords: 'envelope oscillator filter lfo macro',
      run: () => setView('design'),
    },
    {
      label: 'Browse demo songs',
      scope: 'Studio',
      keywords: 'original tracks examples styles demo library explore',
      run: () => openSongImport('browse'),
    },
    {
      label: 'Explore Cathedral Relay',
      scope: 'Demo',
      keywords: 'example electronic strings choir bass song',
      run: () => openSongImport('cathedral-relay'),
    },
    {
      label: 'Import MIDI song',
      scope: 'Studio',
      keywords: 'file midi mid tracks arrangement instruments whole song',
      run: openSongImport,
    },
    {
      label: 'Launch clips and scenes',
      scope: 'Studio',
      keywords: 'drums sampler sequence session',
      run: () => {
        setStudioSection('session');
        setView('studio');
      },
    },
    {
      label: 'Arrange and export a song',
      scope: 'Studio',
      keywords: 'wav stems midi arrangement mix',
      run: () => {
        setStudioSection('arrange');
        setView('studio');
      },
    },
    {
      label: 'Record and edit long takes',
      scope: 'Timeline',
      keywords: 'warp tempo comping takes vocal microphone audio record',
      run: () => setView('timeline'),
    },
    {
      label: 'Connect MIDI controller',
      scope: 'MIDI',
      keywords: 'korg learn channel keyboard usb',
      run: () => {
        setPanel('midi');
        if (midi.status !== 'connected') void i.midi.connect();
      },
    },
    {
      label: 'Open project and backups',
      scope: 'Project',
      keywords: 'save open load import export backup recovery draft file',
      run: () => setPanel('projects'),
    },
    {
      label: 'Save project',
      scope: 'Project',
      shortcut: 'Ctrl / ⌘ S',
      keywords: 'save current session',
      run: () => void save(),
    },
    {
      label: 'Open interactive lessons',
      scope: 'Learn',
      keywords: 'tutorial help learn replay',
      run: () => openLessons('', commandOrigin.current),
    },
    {
      label: 'Read the handbook',
      scope: 'Learn',
      keywords: 'guide search manual help',
      run: () => openHelp('', commandOrigin.current),
    },
  ].map((a) => ({
    ...a,
    run: () => {
      setPanel(null);
      a.run();
    },
  }));
  const presetDefault = library[cursor];
  const performanceKeys = (
    <Keyboard
      emit={i.live}
      release={i.release}
      active={tele.notes}
      enabled={ready || preparingAudio}
      canType={!panel && !learnOpen && !audioModal}
      notify={notify}
      resetKey={resetKey}
      settings={controller}
      onSettingsChange={setController}
      bendRange={patch.bendRange}
    />
  );
  return (
    <div className={'instrument ' + (focused ? 'focus-mode' : '')}>
      <aside className="legacy-workspace-banner" aria-label="Legacy workspace">
        <span><strong>Legacy workspace</strong> · Your existing songs, recordings, and projects remain here.</span>
        <a href={workspaceURL(window.location.href, 'instrument')}>Open focused instrument</a>
      </aside>
      <header className="mast">
        <div className="brand">
          <div className="mark">
            <Prism />
          </div>
          <div>
            <h1>
              CHROMA<span>FORGE</span>
            </h1>
            <p>SPECTRAL SYNTHESIZER</p>
          </div>
        </div>
        <nav aria-label="Workspace views" className="navtabs">
          <button
            disabled={takeBusy}
            aria-current={view === 'perform' ? 'page' : undefined}
            className={view === 'perform' ? 'active' : ''}
            onClick={() => setView('perform')}
          >
            <Activity />
            Performance
          </button>
          <button
            disabled={takeBusy}
            aria-current={view === 'design' ? 'page' : undefined}
            className={view === 'design' ? 'active' : ''}
            onClick={() => {
              setView('design');
              setDesignSection('Oscillators');
            }}
          >
            <SlidersHorizontal />
            Sound design
          </button>
          <button
            disabled={takeBusy}
            aria-current={view === 'studio' ? 'page' : undefined}
            className={view === 'studio' ? 'active' : ''}
            onClick={() => setView('studio')}
          >
            <PanelsTopLeft />
            Studio
          </button>
          <button
            aria-current={view === 'timeline' ? 'page' : undefined}
            className={view === 'timeline' ? 'active' : ''}
            onClick={() => setView('timeline')}
          >
            <AudioLines />
            Timeline
          </button>
        </nav>
        <div className="mast-actions">
          <button className="project-button" onClick={() => setPanel('projects')}>
            <FolderOpen /> Project <ChevronDown size={13} />
          </button>
          <button
            className="help learn-entry"
            aria-label="Learn"
            title="Open tutorials and guides"
            onClick={(event) => openLessons('', event.currentTarget)}
          >
            <BookOpen size={16} /> Learn
          </button>
        </div>
      </header>
      <main>
        <div className="workspace-top">
          <div className="title-group">
            <span className="section-dash" />
            <h2>
              {studioStage ? 'Studio stage' : view === 'design' && !focused
                ? 'Sound design'
                : view === 'studio' && !focused
                  ? 'Production studio'
                  : view === 'timeline' && !focused
                    ? 'Recording timeline'
                    : 'Performance console'}
            </h2>
          </div>
          <div className="view-actions">
            {!focused && <button type="button" className="text-button demo-launcher" title="Browse original demo songs"
              aria-label="Browse demo songs" disabled={takeBusy} onClick={() => openSongImport('browse')}>
              <PanelsTopLeft size={16} /> Demos
            </button>}
            <button
              className="text-button command-open"
              aria-label="Find a command"
              title="Find a command (Ctrl or Command + K)"
              disabled={takeBusy}
              onClick={(event) => { commandOrigin.current = event.currentTarget; setPanel('commands'); }}
            >
              <Search size={16} />
              <span>Commands</span>
            </button>
            <button
              className="panic-top"
              title="Stop all sound and clear sustain (Escape)"
              onClick={stopAll}
            >
              <TriangleAlert size={13} />
              Panic
            </button>
            <button className="text-button fullscreen" title={view==='studio' ? 'View notes from sounding Studio tracks on the spectral field' : undefined} onClick={() => void full()}>
              {focused ? <Minimize2 /> : <Maximize2 />}
              {view==='studio'?(focused?'Exit Studio stage':'Open Studio stage'):(focused?'Exit fullscreen':'Fullscreen')}
            </button>
          </div>
        </div>
        <section className="command-bar" id="learn-performance" tabIndex={-1} aria-label="Instrument controls">
          <div className="patch-module">
            <button
              className="preset-open"
              aria-label={'Browse presets, current preset ' + patch.name}
              onClick={() => setPanel('presets')}
            >
              <span className="patch-icon">
                <Layers3 />
              </span>
              <span>
                <small>PRESET</small>
                <strong>{patch.name}</strong>
              </span>
              <ChevronDown size={14} />
            </button>
            <div className="stepper">
              <button
                aria-label="Previous preset"
                onClick={() => choose(library[(cursor + library.length - 1) % library.length])}
              >
                <ChevronLeft />
              </button>
              <button
                aria-label="Next preset"
                onClick={() => choose(library[(cursor + 1) % library.length])}
              >
                <ChevronRight />
              </button>
            </div>
          </div>
          <div className="clock-module">
            <label htmlFor="bpm">
              {linearTop ? 'TIMELINE BASE' : mappedStudioTempo ? 'SONG TEMPO' : 'TEMPO'}
            </label>
            <div>
              <input
                id="bpm"
                aria-label="Tempo in BPM"
                type="number"
                min={minTempo}
                max={maxTempo}
                step={mappedStudioTempo ? 'any' : 1}
                disabled={tempoLocked}
                key={(linearTop ? 'timeline' : 'studio') + effectiveTempo}
                defaultValue={effectiveTempo}
                onBlur={(e) => {
                  const v = mappedStudioTempo
                    ? e.currentTarget.valueAsNumber
                    : Math.round(e.currentTarget.valueAsNumber);
                  if (v !== effectiveTempo && !changeTempo(v))
                    e.currentTarget.value = String(effectiveTempo);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
              <small>BPM</small>
              <button
                className="tap-tempo"
                title="Tap a beat to set tempo"
                aria-label="Tap tempo"
                onClick={tapTempo}
                disabled={tempoLocked}
              >
                Tap
              </button>
            </div>
          </div>
          <div className="transport-module">
            <button
              className={'icon play ' + (playingTop ? 'selected' : '')}
              aria-label={playLabel}
              title={playLabel}
              disabled={linearTop && (takeBusy || !timeline.tracks.some((t) => t.sections.length))}
              onClick={() => void transport()}
            >
              {playingTop ? <Square size={15} /> : <Play size={16} />}
            </button>
            <button
              ref={wavButton}
              className={'wave-record ' + (rec ? 'is-recording' : '')}
              onClick={() => void capture()}
              disabled={encoding || starting}
            >
              <Circle size={11} />
              {encoding ? 'Encoding…' : rec ? 'Finish WAV' : 'Record WAV'}
            </button>
          </div>
          <div className="connection">
            <button
              className={'midi-button ' + (midi.status === 'connected' ? 'connected' : '')}
              title={midi.message}
              aria-label={midi.status === 'connected' ? midi.deviceName : 'Connect MIDI'}
              onClick={() => {
                setPanel('midi');
                reportLearnAction('midi-opened');
                if (midi.status !== 'connected') void i.midi.connect();
              }}
            >
              <Waypoints size={16} />
              <span className="midi-name">
                {midi.status === 'connected' ? (
                  midi.deviceName
                ) : (
                  <>
                    <span className="connect-word">Connect </span>MIDI
                  </>
                )}
              </span>
              <i className={midi.activity ? 'pulse' : ''} />
            </button>
            <button
              className={'audio-button ' + (ready ? 'on' : '')}
              disabled={preparingAudio}
              onClick={() => (ready ? setPanel('diagnostics') : void start().catch(() => {}))}
            >
              <Power size={15} />
              {preparingAudio
                ? 'Starting…'
                : ready
                  ? 'Audio on'
                  : audio === 'suspended' || audio === 'interrupted'
                    ? 'Resume audio'
                    : 'Start audio'}
            </button>
          </div>
        </section>
        {patch.recordedBank && ready && (view === 'perform' || view === 'design') && (
          <div className="recorded-status" data-state={bankState}>
            <span role="status">{bankMessage || 'Recordings ready to play'}</span>
            {bankState === 'error' && <button type="button" onClick={() => i.audio.retryRecordedSound()}>Retry instrument</button>}
          </div>
        )}
        <Learning
          libraryOpen={learnOpen}
          initialQuery={lessonQuery}
          onLibraryChange={changeLessonLibrary}
          returnTarget={guideOrigin.current}
          onNavigate={navigateLearn}
          audioRunning={ready}
          hidden={focused}
          panelHost={learnHost}
          onHandbook={openHelp}
        />
        {view === 'timeline' && !focused ? (
          <Suspense fallback={loadingPanel}>
            <TimelineWorkspace
              key={sessionId}
              ref={timelineControls}
              phrase={loop.phrase}
              onWavReady={(blob, filename, requestDownload) => presentWav(blob, filename, 'Timeline export', requestDownload)}
              focusRequest={timelineFocus}
              engine={i.audio}
              timeline={timeline}
              onChange={history.setTimeline}
              onUndo={() => historyStep('timeline', 'undo')}
              onRedo={() => historyStep('timeline', 'redo')}
              canUndo={canStep('timeline', 'undo')}
              canRedo={canStep('timeline', 'redo')}
              startAudio={start}
              notify={notify}
              name={name}
              keyboard={performanceKeys}
              onBusyChange={setTakeBusy}
              onPlayChange={setTimelinePlaying}
              beforePlay={() => player.stop()}
            />
          </Suspense>
        ) : view === 'studio' && !focused ? (
          <div id={'learn-' + studioSection}>
            <Suspense fallback={loadingPanel}>
              <Studio
                grooves={grooves}
                userPresets={shelf}
                arrangementAudio={{
                  exportPrintTrack: typeof exportEffectTarget === 'object' ? exportEffectTarget?.trackId : undefined,
                  onExportPrintOpened: clearExportEffectTarget,
                  timeline, onTimelineChange: history.setTimeline,
                  onTimelineUndo: canStep('timeline', 'undo') ? () => historyStep('timeline', 'undo') : undefined,
                  onTimelineRedo: canStep('timeline', 'redo') ? () => historyStep('timeline', 'redo') : undefined,
                  songClipboard, onSongClipboardChange: setSongClipboard,
                  onSongTimeChange: history.setSong,
                  onSongTimeUndo: canStep('song', 'undo') ? () => historyStep('song', 'undo') : undefined,
                  onSongTimeRedo: canStep('song', 'redo') ? () => historyStep('song', 'redo') : undefined,
                  songTimeLock, songHistoryHint: history.songStepBlock('undo') ?? history.songStepBlock('redo'),
                  onFreezeBusyChange: setStudioFreezeBusy,
                  onConsolidateRange: addConsolidatedRange, onConsolidateBusyChange: setConsolidating,
                }}
                midi={i.midi}
                importNotes={
                  importReport && studio.tracks.some((t) => importReport.tracks.has(t.id))
                    ? importReport.notes
                    : undefined
                }
                importSong={
                  <MidiSongImport
                    key={sessionId}
                    engine={i.audio}
                    stopOtherPreviews={()=>{i.audio.stopAudition();player.rangeAudition.stop();player.stopSampleAudition();}}
                    currentBpm={loop.phrase.bpm}
                    openRequest={songImportRequest}
                    exampleRequestId={exampleRequestId}
                    onRequestOpened={songRequestOpened}
                    onDismiss={dismissSongBrowser}
                    replacingSong={
                      studio.tracks.length > 0 ||
                      studio.arrangement.length > 0 ||
                      studio.assets.length > 0 ||
                      studio.scenes.length !== 1 ||
                      studio.scenes[0].name !== 'Scene 1' ||
                      studio.scenes[0].bars !== 2 ||
                      !!studio.conductor ||
                      studio.masterGain !== 1
                    }
                    onImport={applyMidiSong}
                    onAudition={startAudition}
                    onStopAudition={endAudition}
                  />
                }
                studio={studio}
                onChange={setStudio}
                onLoadDemo={(next, bpm) => {
                  liveTrackRack(i.audio, player).stop();
                  if (i.loop.getSnapshot().mode !== 'stopped') i.loop.stop();
                  setStudio(next, { before: i.loop.getSnapshot().phrase.bpm, after: bpm });
                  setSongClipboard(null);
                  i.loop.setTempo(bpm);
                }}
                playback={player}
                nativeRack={
                  <OptionalPanelBoundary name="Native track effects">
                    <LiveTrackRackPanel
                      onReveal={exportEffectTarget === 'rack' ? clearExportEffectTarget : undefined}
                      engine={i.audio}
                      player={player}
                      studio={studio}
                      onChange={setStudio}
                      startAudio={start}
                    />
                  </OptionalPanelBoundary>
                }
                patch={patch}
                phrase={loop.phrase}
                startAudio={start}
                notify={notify}
                section={studioSection}
                onSectionChange={setStudioSection}
                onEditPhrase={editStudioPhrase}
                onUndo={canStep('studio', 'undo') ? () => historyStep('studio', 'undo') : undefined}
                onRedo={canStep('studio', 'redo') ? () => historyStep('studio', 'redo') : undefined}
              />
            </Suspense>
            <details className="rack play-along">
              <summary>Play along on the virtual keyboard</summary>
              {performanceKeys}
            </details>
            <StudioExports
              rack={liveTrackRack(i.audio, player)}
              isRecording={rec}
              recorderBusy={starting || encoding || takeBusy}
              onRecordMix={(button) => void capture(button)}
              onShowRack={() => { setExportEffectTarget('rack'); setStudioSection('mixer'); }}
              onShowPrint={(trackId) => { setExportEffectTarget({ trackId }); setStudioSection('arrange'); }}
              onBusyChange={setStudioExportBusy}
              onBounceToTimeline={addBouncedTrack}
              onWavReady={(blob, filename) => presentWav(blob, filename, 'Studio export')}
              timeline={timeline}
              player={player}
              studio={studio}
              bpm={loop.phrase.bpm}
              name={name}
              notify={notify}
            />
          </div>
        ) : (
          <>
            {view === 'design' && !focused ? (
              <section className="rack designer" id="learn-design">
                <Suspense fallback={loadingPanel}>
                  <SoundDesigner
                    key={designSection}
                    patch={patch}
                    defaults={presetDefault}
                    auditionSample={(p, key, velocity) =>
                      i.audio.audition(p, {
                        bpm: 100,
                        notes: [{ note: key, velocity: velocity / 127, start: 0, length: 1 }],
                      }, samplePreviewOwner.current)
                    }
                    stopSampleAudition={() => i.audio.stopAudition(samplePreviewOwner.current)}
                    onControl={(t, v) => {
                      i.control(t, v);
                      reportLearnAction('patch-edited');
                    }}
                    onChange={(p) => {
                      i.edit(p);
                      reportLearnAction('patch-edited');
                    }}
                    section={designSection}
                  />
                </Suspense>
              </section>
            ) : null}
            <div className="performance-grid" id="performance-field" tabIndex={-1}>
              <Stage
                readAnalysis={i.audio.readMasterAnalysis}
                releaseAnalysis={i.audio.releaseMasterAnalysis}
                patch={patch}
                getVisuals={readVisuals}
                onControl={i.control}
                onVisualChange={(changes) =>
                  i.edit({ ...i.getPatch(), visual: { ...i.getPatch().visual, ...changes } })
                }
              />
              <Macros
                patch={patch}
                defaults={presetDefault}
                onControl={i.control}
                onMap={() => {
                  setDesignSection('Mappings');
                  setView('design');
                  setFocused(false);
                  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                peak={tele.peak}
                volume={patch.volume}
              />
            </div>
            {performanceKeys}
            {!focused && (
              <>
                <ArpPanel instrument={i} />
                <FaderBank
                  patch={patch}
                  defaults={presetDefault}
                  assignments={controller.faders}
                  onControl={i.control}
                  onAssign={(index, target) =>
                    setController((current) => ({
                      ...current,
                      faders: current.faders.map((old, n) => (n === index ? target : old)),
                    }))
                  }
                />
                <div id="learn-loop" tabIndex={-1}>
                  <LoopPanel
                    looper={i.loop}
                    startAudio={start}
                    notify={notify}
                    bendRange={patch.bendRange}
                  />
                </div>
                <div id="learn-capture">
                  <CapturePanel
                    onSaveCopy={saveCaptureBackup}
                    instrument={i}
                    notify={notify}
                    onCapture={(capturedPatch, phrase) => {
                      if (
                        i.audio.recording ||
                        !['playing', 'stopped'].includes(i.loop.getSnapshot().mode)
                      )
                        throw Error('Finish recording before recalling a take.');
                      // Keep the current Studio, device mappings and all named saves.
                      choose(capturedPatch);
                      i.loop.load(phrase);
                      setResetKey((n) => n + 1);
                    }}
                  />
                </div>
                {editingClip && (
                  <div className="return-clip">
                    <span>Editing a Studio clip</span>
                    <button disabled={loop.mode !== 'stopped'} onClick={writeStudioClip}>
                      Save notes back to Studio
                    </button>
                    <button
                      onClick={() => {
                        setEditingClip(null);
                        setView('studio');
                      }}
                    >
                      Return without writing
                    </button>
                  </div>
                )}
                <div id="learn-piano-roll">
                  <PhraseEditor looper={i.loop} notify={notify} grooves={grooves} onGroovesChange={setProjectGrooves} audio={i.audio} patch={patch} />
                </div>
                <Suspense fallback={loadingPanel}>
                  <DeviceWorkshop key={resetKey} instrument={i} looper={i.loop} audio={i.audio} patch={patch} programs={devicePrograms}
                    onProgramsChange={setDevicePrograms} notify={notify} />
                </Suspense>
                <ClipSources
                  onImportSong={openSongImport}
                  onPanic={subscribeToPanic}
                  timelineAssets={timeline.assets}
                  bpm={loop.phrase.bpm}
                  hasPhrase={!!loop.phrase.layers.length}
                  blocked={loop.mode !== 'stopped'}
                  notify={notify}
                  onApply={(p) => i.loop.load(p)}
                />
              </>
            )}
          </>
        )}
        <footer className="statusbar">
          <DraftStatus recovery={drafts} onOpen={() => setPanel('projects')} />
          <span className={'sys ' + (ready ? 'ready' : '')}>
            <i />
            {ready ? 'Audio online' : 'Audio ' + (audio === 'off' ? 'offline' : audio)}
          </span>
          <span>{i.audio.sampleRate ? i.audio.sampleRate / 1000 + ' kHz' : '— kHz'}</span>
          <span data-testid="synth-voice-count">
            {tele.count} {tele.count === 1 ? 'voice' : 'voices'}
          </span>
          <button onClick={() => setPanel('diagnostics')}>
            <Activity size={13} /> Diagnostics
          </button>
        </footer>
        {!focused && (
          <div className="support-links">
            <button onClick={() => setPanel('guide')}>Quick reference &amp; download</button>
            <button
              onClick={(event) => openHelp('', event.currentTarget)}
            >
              Musician’s handbook
            </button>
          </div>
        )}
      </main>
      {view === 'perform' && !focused && !panel && !learnOpen && !audioModal && <PerformanceNav />}
      {panel && (
        <Dialog
          title={titles[panel]}
          onClose={() => {
            if (panel === 'presets') i.audio.stopAudition();
            if (panel === 'handbook')
              requestAnimationFrame(() => guideOrigin.current?.focus({ preventScroll: true }));
            setPanel(null);
          }}
        >
          <div ref={setLearnHost} />
          <Suspense fallback={loadingPanel}>
            {panel === 'handbook' && (
              <Handbook
                initialQuery={handbookQuery}
                onLearn={openLessons}
              />
            )}
            {panel === 'commands' && <QuickActions actions={shortcuts} onHelp={(query) => openHelp(query, commandOrigin.current)} />}
            {panel === 'midi' && (
              <OptionalPanelBoundary name="MIDI connections">
                <MidiPanel manager={i.midi} recorded={!!patch.recordedBank} />
              </OptionalPanelBoundary>
            )}
            {panel === 'presets' && (
              <PresetManager
                patch={patch}
                userPresets={shelf}
                onAudition={startAudition}
                onStopAudition={() => i.audio.stopAudition()}
                onChange={choose}
                onUserPresetsChange={setShelf}
                onClose={() => {
                  i.audio.stopAudition();
                  setPanel(null);
                }}
              />
            )}
            {panel === 'projects' && (
              <>
                <DraftRecovery recovery={drafts} blocked={locked} />
                <OptionalPanelBoundary name="Project desk">
                  <ProjectDesk
                    name={name}
                    onNameChange={setName}
                    sessions={sessions}
                    isDirty={() => baseline !== serializeProject(pack())}
                    replaceBlocked={locked}
                    onSave={save}
                    onOpen={openSaved}
                    onDiscardChanges={drafts.discardCurrent}
                    onBundle={bundleOut}
                    onNew={newSession}
                    onExport={projectOut}
                    onImport={(p) => {
                      restore(p, newId());
                      notify('Project imported. Save it to keep a local copy.');
                    }}
                    previewWavFirst={previewWavFirst}
                    onPreviewWavFirst={changeWavDownloadSetting}
                    recordingFormat={recordingFormat}
                    onRecordingFormat={changeRecordingFormat}
                    recordingBusy={rec || encoding}
                    maxRecordingSeconds={i.audio.recordingSecondsFor(recordingFormat)}
                    onWav={lastWav || hasSavedWav ? openLastWav : undefined}
                    onRecordings={() => setRecordingsOpen(true)}
                    notify={notify}
                  />
                </OptionalPanelBoundary>
              </>
            )}
            {panel === 'guide' && (
              <div className="guide">
                <p>Plug in your controller, or start with the computer keyboard.</p>
                <ol>
                  <li>
                    <strong>Start audio.</strong> Choose a preset. By default, play the white keys with A, S, D,
                    F, G, H, and J. W, E, T, Y, and U play the black keys. Hold 1–8 for chords.
                    Choose Pads to change their root and scale.
                  </li>
                  <li>
                    <strong>Connect MIDI.</strong> Open the instrument in its own HTTPS Chrome or
                    Edge tab, allow MIDI, and choose your input. Use MIDI Learn to assign a knob.
                  </li>
                  <li>
                    <strong>Shape the sound.</strong> Drag the spectral field to move two
                    parameters. Use the virtual pitch wheel, modulation, pressure and sustain under
                    the keyboard. Open Virtual faders to assign eight controls for a take.
                  </li>
                  <li>
                    <strong>Capture an idea.</strong> Record into Phrase looper to edit and overdub.
                    Export MIDI sends a recorded phrase to your DAW. Record WAV captures the stereo
                    mix until you select Finish WAV. Listen to the result there or reopen it from
                    Project → Recordings to find earlier takes.
                  </li>
                </ol>
                <p>
                  Use Panic or Escape to cut all sound. Project saves your session on this device
                  and exports a portable JSON backup.
                </p>
                <button
                  className="primary"
                  onClick={() => {
                    setPanel(null);
                  }}
                >
                  Back to instrument
                </button>
                {import.meta.env.PROD && (
                  <DesktopDownload><Download size={15} /> Download app, source and guide</DesktopDownload>
                )}
              </div>
            )}
            {panel === 'diagnostics' && (
              <div className="diag">
                <dl>
                  {Object.entries({
                    'Audio state': audio,
                    'Sample rate': i.audio.sampleRate
                      ? i.audio.sampleRate + ' Hz'
                      : 'Start audio to measure',
                    'Audio latency': i.audio.latency
                      ? (i.audio.latency * 1000).toFixed(1) + ' ms (browser estimate)'
                      : 'Unavailable',
                    'Active voices': tele.count,
                    'Last WAV recovery': wavProblem || (lastWav || hasSavedWav ? wavStorage : 'No recording yet'),
                    'MIDI status': midi.status,
                    'MIDI input': midi.deviceName || 'No input selected',
                    Context: window.isSecureContext ? 'Secure' : 'Insecure',
                    Window: window.self === window.top ? 'Standalone' : 'Embedded',
                    Recording: rec ? 'Capturing stereo PCM' : 'Idle',
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
                <button onClick={() => setPanel('midi')}>
                  <Unplug size={16} />
                  MIDI settings
                </button>
              </div>
            )}
            {notice && (
              <div className="inline-notice" role="status">
                {notice}
              </div>
            )}
          </Suspense>
        </Dialog>
      )}
      {wavOpen && lastWav && !recordingsOpen && (
        <WavReceipt
          take={lastWav}
          storage={wavStorage}
          onClose={closeWav}
          onRecordings={() => {
            if (wavStorage === 'saved') setWavOpen(false);
            setRecordingsOpen(true);
          }}
          storageError={wavProblem}
          onRetry={() => saveWav(lastWav, wavRevision.current)}
        />
      )}
      {recordingsOpen && (
        <Suspense fallback={loadingPanel}>
          <Recordings onClose={() => setRecordingsOpen(false)} />
        </Suspense>
      )}
      {notice && !panel && !audioModal && (
        <div className="toast" role="status">
          <Radio size={15} />
          {notice}
          <button aria-label="Dismiss notification" onClick={() => setNotice('')}>
            ×
          </button>
        </div>
      )}
    </div>
  );
}
