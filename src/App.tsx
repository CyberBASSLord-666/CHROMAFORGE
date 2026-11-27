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
import { version } from '../package.json';
import { Instrument } from './instrument';
import {
  FACTORY_PRESETS,
  exportProject,
  loadUserPresets,
  makeProject,
  newId,
  defaultControllerSettings,
  type KeyboardSettings,
  type Patch,
  type Project,
} from './model';
import { MidiPanel } from './midi/MidiPanel';
import { Learning } from './learn/Learning';
import { reportLearnAction, type LearnDestination } from './learn/model';
import { StudioExports } from './studio/Exports';
import { StudioPlayback } from './studio/playback';
import { emptyStudio } from './studio/model';
import { useStudioHistory } from './studio/useStudioHistory';
import type { Phrase } from './loop/phrase';
import { ArpPanel } from './arp/ArpPanel';
import { CapturePanel } from './capture/CapturePanel';
import { PhraseEditor } from './editor/PhraseEditor';
import { ClipSources } from './composer/ClipSources';
import { LoopPanel } from './loop/LoopPanel';
import { Stage } from './stage/Stage';
import { emptyPhrase } from './loop/phrase';
import { ProjectDesk } from './ui/ProjectDesk';
import { FaderBank } from './ui/FaderBank';
import { Keyboard } from './ui/Keyboard';
import { Macros } from './ui/Macros';
import { Dialog } from './ui/Dialog';
import {
  download,
  fileStem,
  listSessions,
  readSessionAsync,
  rememberSession,
  storeSessionAsync,
  type SessionEntry,
} from './ui/Sessions';
const Studio = lazy(() => import('./studio/Studio').then((m) => ({ default: m.Studio })));
const PresetManager = lazy(() =>
  import('./design/Editor').then((m) => ({ default: m.PresetManager })),
);
const SoundDesigner = lazy(() =>
  import('./design/Editor').then((m) => ({ default: m.SoundDesigner })),
);
const Handbook = lazy(() => import('./ui/Handbook').then((m) => ({ default: m.Handbook })));
const loadingPanel = (
  <p className="panel-loading" role="status">
    Opening workspace…
  </p>
);
type Panel = 'projects' | 'midi' | 'presets' | 'guide' | 'handbook' | 'diagnostics' | null;
const titles = {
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
export function App({ instrument: i }: { instrument: Instrument }) {
  const patch = useSyncExternalStore(i.subscribe, i.getPatch),
    midi = useSyncExternalStore(i.midi.subscribe, i.midi.getSnapshot),
    loop = useSyncExternalStore(i.loop.subscribe, i.loop.getSnapshot),
    arp = useSyncExternalStore(i.arp.subscribe, i.arp.getSnapshot);
  const [panel, setPanel] = useState<Panel>(null),
    [view, setView] = useState<'perform' | 'design' | 'studio'>('perform'),
    [designSection, setDesignSection] = useState<'Mappings' | 'Oscillators'>('Oscillators');
  const [audio, setAudio] = useState<string>(i.audio.state),
    [starting, setStarting] = useState(false),
    [focused, setFocused] = useState(false);
  const [resetKey, setResetKey] = useState(0),
    [rec, setRec] = useState(false),
    [encoding, setEncoding] = useState(false),
    [lastWav, setLastWav] = useState<Blob | null>(null);
  const previousArpEnabled = useRef(arp.enabled);
  useEffect(() => {
    if (previousArpEnabled.current !== arp.enabled) {
      previousArpEnabled.current = arp.enabled;
      setResetKey((value) => value + 1);
    }
  }, [arp.enabled]);
  const [name, setName] = useState(i.initialSession?.project.name || 'Untitled session'),
    [sessionId, setSessionId] = useState(() => i.initialSession?.id || newId()),
    [sessions, setSessions] = useState<SessionEntry[]>([]);
  const [controller, setController] = useState<KeyboardSettings>(
    () => i.initialSession?.project.controller ?? defaultControllerSettings(),
  );
  const [shelf, setShelf] = useState<Patch[]>(() => {
    try {
      return loadUserPresets();
    } catch (e) {
      i.startupMessage = errorText(e);
      return [];
    }
  });
  const [notice, setNotice] = useState(i.startupMessage);
  const [learnOpen, setLearnOpen] = useState(false);
  const handbookTrigger = useRef<HTMLButtonElement | null>(null);
  const learnButton = useRef<HTMLButtonElement>(null);
  const [learnHost, setLearnHost] = useState<HTMLDivElement | null>(null);
  const [studioSection, setStudioSection] = useState<'session' | 'arrange' | 'mixer'>('session');
  const { studio, setStudio, restoreStudio, undoStudio, redoStudio } = useStudioHistory(
    () => i.initialSession?.project.studio ?? emptyStudio(),
  );
  const [editingClip, setEditingClip] = useState<{
    trackId: string;
    sceneId: string;
    original: Phrase;
  } | null>(null);
  const [player] = useState(() => new StudioPlayback(i.audio));
  useEffect(() => {
    player.setSession(studio);
  }, [player, studio]);
  useEffect(() => {
    player.setTempo(loop.phrase.bpm);
  }, [player, loop.phrase.bpm]);
  useEffect(() => () => player.dispose(), [player]);
  const [tele, setTele] = useState({ peak: 0, notes: new Set<number>(), count: 0 });
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notify = useCallback((s: string) => {
    clearTimeout(toastTimer.current);
    setNotice(s);
    toastTimer.current = setTimeout(() => setNotice(''), 5500);
  }, []);
  const readVisuals = useCallback(() => i.audio.getVisuals(), [i]);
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
    );
  const [baseline, setBaseline] = useState(() => JSON.stringify(pack()));
  const waveName = () =>
    fileStem(name) + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.wav';
  const saveWav = (blob: Blob) => {
    setLastWav(blob);
    download(blob, waveName());
    reportLearnAction('wav-exported');
    notify('Stereo WAV exported.');
  };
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
      if (i.audio.state !== 'running') {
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
      setLastWav(blob);
      notify('Recording finished. Download the captured WAV from Project.');
    };
    return () => {
      i.audio.onRecordingLimit = undefined;
    };
  }, [i, notify]);
  useEffect(() => {
    if (audio !== 'running') {
      setTele({ peak: 0, notes: new Set(), count: 0 });
      return;
    }
    const timer = setInterval(() => {
      const v = i.audio.getVisuals();
      setTele({
        peak: v.peak,
        notes: new Set(v.voices.filter((v) => v.level > 0.015).map((v) => v.note)),
        count: v.voices.length,
      });
    }, 85);
    return () => clearInterval(timer);
  }, [audio, i]);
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
    if (destination === 'song-export') {
      setView('studio');
      setStudioSection('arrange');
    } else if (destination === 'session' || destination === 'arrange' || destination === 'mixer') {
      setView('studio');
      setStudioSection(destination);
    } else setView(destination === 'design' ? 'design' : 'perform');
    requestAnimationFrame(() => {
      const region = document.getElementById('learn-' + destination);
      if (destination === 'song-export' && region instanceof HTMLDetailsElement) region.open = true;
      if (destination === 'piano-roll') {
        const details = region?.querySelector('details');
        if (details) details.open = true;
      }
      region?.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  };
  async function full() {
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
    setResetKey((v) => v + 1);
  }
  const library = useMemo(() => [...FACTORY_PRESETS, ...shelf], [shelf]),
    cursor = Math.max(
      0,
      library.findIndex((p) => p.id === patch.id),
    );
  async function capture() {
    if (encoding || starting) return;
    try {
      if (i.audio.recording) {
        setEncoding(true);
        const blob = await i.audio.stopRecording();
        setRec(false);
        saveWav(blob);
      } else {
        if (i.audio.state !== 'running') await start();
        i.audio.startRecording();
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
  async function save(copy = false) {
    try {
      const id = copy ? newId() : sessionId;
      const project = pack();
      await storeSessionAsync(project, id);
      setBaseline(JSON.stringify(project));
      setSessionId(id);
      refresh();
      reportLearnAction('project-saved');
      notify('Project saved on this device.');
      return true;
    } catch (e) {
      notify('Save failed. ' + errorText(e) + ' Export JSON keeps a portable copy.');
      return false;
    }
  }
  async function saveCaptureBackup() {
    try {
      const p = pack();
      await storeSessionAsync({ ...p, name: p.name.slice(0, 78) + ' · before capture' }, newId());
      refresh();
      return true;
    } catch (e) {
      notify('Could not back up the current session. ' + errorText(e));
      return false;
    }
  }
  function restore(p: Project, id: string) {
    i.restore(p);
    setResetKey((v) => v + 1);
    setName(p.name);
    setController(p.controller);
    restoreStudio(p.studio);
    setEditingClip(null);
    setBaseline(exportProject(p));
    setSessionId(id);
    setPanel(null);
  }
  function projectOut() {
    try {
      download(
        new Blob([exportProject(pack())], { type: 'application/json' }),
        fileStem(name) + '.chromaforge.json',
      );
      reportLearnAction('project-exported');
      notify('Project JSON exported.');
    } catch (e) {
      notify('Export failed. ' + errorText(e));
    }
  }
  async function openSaved(id: string) {
    let recoveryMessage = '';
    const p = await readSessionAsync(id, (message) => {
      recoveryMessage = message;
    });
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
          : { ...t, clips: { ...t.clips, [sceneId]: { kind: 'synth', phrase } } },
      ),
    });
    setEditingClip(null);
    setView('studio');
    setStudioSection('session');
    notify('Edited notes and automation saved to the Studio clip.');
  }
  const ready = audio === 'running',
    mode = loop.mode as string,
    isPlaying = mode !== 'stopped' && mode !== 'idle';
  async function transport() {
    try {
      if (view === 'studio' && !focused) {
        if (studioMode !== 'stopped') player.stop();
        else if (studio.tracks.length) {
          await start();
          if (studio.arrangement.length) await player.playArrangement();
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
  const studioTop = view === 'studio' && !focused;
  const playingTop = studioTop ? studioMode !== 'stopped' : isPlaying;
  const playLabel = studioTop
    ? playingTop
      ? 'Stop Studio playback'
      : studio.arrangement.length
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
  const presetDefault = library.find((p) => p.id === patch.id) || FACTORY_PRESETS[0];
  const performanceKeys = (
    <Keyboard
      emit={i.live}
      release={i.release}
      active={tele.notes}
      enabled={ready}
      canType={!panel && !learnOpen}
      notify={notify}
      resetKey={resetKey}
      settings={controller}
      onSettingsChange={setController}
      bendRange={patch.bendRange}
    />
  );
  return (
    <div className={'instrument ' + (focused ? 'focus-mode' : '')}>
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
          <button className={view === 'perform' ? 'active' : ''} onClick={() => setView('perform')}>
            <Activity />
            Performance
          </button>
          <button
            className={view === 'design' ? 'active' : ''}
            onClick={() => {
              setView('design');
              setDesignSection('Oscillators');
            }}
          >
            <SlidersHorizontal />
            Sound design
          </button>
          <button className={view === 'studio' ? 'active' : ''} onClick={() => setView('studio')}>
            <PanelsTopLeft />
            Studio
          </button>
        </nav>
        <div className="mast-actions">
          <button className="project-button" onClick={() => setPanel('projects')}>
            <FolderOpen /> Project <ChevronDown size={13} />
          </button>
          <button
            ref={learnButton}
            className="help learn-entry"
            aria-label="Learn"
            title="Open tutorials and guides"
            onClick={() => setLearnOpen(true)}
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
              {view === 'design' && !focused
                ? 'Sound design'
                : view === 'studio' && !focused
                  ? 'Production studio'
                  : 'Performance console'}
            </h2>
          </div>
          <div className="view-actions">
            <button
              className="panic-top"
              title="Stop all sound and clear sustain (Escape)"
              onClick={stopAll}
            >
              <TriangleAlert size={13} />
              Panic
            </button>
            <button className="text-button fullscreen" onClick={() => void full()}>
              {focused ? <Minimize2 /> : <Maximize2 />}
              {focused ? 'Exit fullscreen' : 'Fullscreen'}
            </button>
          </div>
        </div>
        <Learning
          libraryOpen={learnOpen}
          onLibraryChange={setLearnOpen}
          onNavigate={navigateLearn}
          audioRunning={ready}
          hidden={focused}
          panelHost={learnHost}
          onHandbook={() => {
            handbookTrigger.current = learnButton.current;
            setLearnOpen(false);
            setPanel('handbook');
          }}
        />
        <section className="command-bar" id="learn-performance" aria-label="Instrument controls">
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
            <label htmlFor="bpm">TEMPO</label>
            <div>
              <input
                id="bpm"
                aria-label="Tempo in BPM"
                type="number"
                min="30"
                max="300"
                key={loop.phrase.bpm}
                defaultValue={loop.phrase.bpm}
                onBlur={(e) => {
                  const v = Math.round(+e.target.value);
                  if (v >= 30 && v <= 300) {
                    try {
                      i.loop.setTempo(v);
                    } catch (x) {
                      notify(errorText(x));
                    }
                  }
                  e.target.value = String(i.loop.getSnapshot().phrase.bpm);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
              <small>BPM</small>
            </div>
          </div>
          <div className="transport-module">
            <button
              className={'icon play ' + (playingTop ? 'selected' : '')}
              aria-label={playLabel}
              title={playLabel}
              onClick={() => void transport()}
            >
              {playingTop ? <Square size={15} /> : <Play size={16} />}
            </button>
            <button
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
              disabled={starting}
              onClick={() => (ready ? setPanel('diagnostics') : void start().catch(() => {}))}
            >
              <Power size={15} />
              {starting
                ? 'Starting…'
                : ready
                  ? 'Audio on'
                  : audio === 'suspended' || audio === 'interrupted'
                    ? 'Resume audio'
                    : 'Start audio'}
            </button>
          </div>
        </section>
        {view === 'studio' && !focused ? (
          <div id={'learn-' + studioSection}>
            <Suspense fallback={loadingPanel}>
              <Studio
                studio={studio}
                onChange={setStudio}
                playback={player}
                patch={patch}
                phrase={loop.phrase}
                startAudio={start}
                notify={notify}
                section={studioSection}
                onSectionChange={setStudioSection}
                onEditPhrase={editStudioPhrase}
                onUndo={undoStudio}
                onRedo={redoStudio}
              />
            </Suspense>
            <details className="rack play-along">
              <summary>Play along on the virtual keyboard</summary>
              {performanceKeys}
            </details>
            <StudioExports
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
            <div className="performance-grid">
              <Stage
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
                <div id="learn-loop">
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
                  <PhraseEditor looper={i.loop} notify={notify} />
                </div>
                <ClipSources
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
              onClick={(e) => {
                handbookTrigger.current = e.currentTarget;
                setPanel('handbook');
              }}
            >
              Musician’s handbook
            </button>
          </div>
        )}
      </main>
      {panel && (
        <Dialog
          title={titles[panel]}
          onClose={() => {
            if (panel === 'presets') i.audio.stopAudition();
            if (panel === 'handbook')
              requestAnimationFrame(() => handbookTrigger.current?.focus({ preventScroll: true }));
            setPanel(null);
          }}
        >
          <div ref={setLearnHost} />
          <Suspense fallback={loadingPanel}>
            {panel === 'handbook' && (
              <Handbook
                onLearn={() => {
                  setPanel(null);
                  setLearnOpen(true);
                }}
              />
            )}
            {panel === 'midi' && <MidiPanel manager={i.midi} />}
            {panel === 'presets' && (
              <PresetManager
                patch={patch}
                userPresets={shelf}
                onAudition={(p) => i.audio.audition(p)}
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
              <ProjectDesk
                name={name}
                onNameChange={setName}
                sessions={sessions}
                isDirty={() => baseline !== JSON.stringify(pack())}
                replaceBlocked={
                  rec || encoding
                    ? 'Finish the WAV recording first.'
                    : ['count-in', 'armed', 'recording', 'overdubbing'].includes(mode)
                      ? 'Stop phrase recording first.'
                      : undefined
                }
                onSave={save}
                onOpen={openSaved}
                onNew={newSession}
                onExport={projectOut}
                onImport={(p) => {
                  restore(p, newId());
                  notify('Project imported. Save it to keep a local copy.');
                }}
                onWav={lastWav ? () => saveWav(lastWav) : undefined}
                notify={notify}
              />
            )}
            {panel === 'guide' && (
              <div className="guide">
                <p>Plug in your controller, or start with the computer keyboard.</p>
                <ol>
                  <li>
                    <strong>Start audio.</strong> Choose a preset. Play the white keys with A, S, D,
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
                    mix until you select Finish WAV.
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
                  <a
                    className="release-download"
                    href={
                      document.querySelector('meta[name="chromaforge-standalone"]')
                        ? 'https://github.com/CyberBASSLord-666/CHROMAFORGE/releases/tag/v' +
                          version
                        : import.meta.env.BASE_URL + 'CHROMAFORGE-' + version + '.zip'
                    }
                  >
                    <Download size={15} /> Download app, source and guide
                  </a>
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
      {notice && !panel && (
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
