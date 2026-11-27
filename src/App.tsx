import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Activity,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Download,
  FolderOpen,
  KeyboardMusic,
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
import { LoopPanel } from './loop/LoopPanel';
import { Stage } from './stage/Stage';
import { PresetManager, SoundDesigner } from './design/Editor';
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
  readSession,
  rememberSession,
  storeSession,
  type SessionEntry,
} from './ui/Sessions';
type Panel = 'projects' | 'midi' | 'presets' | 'guide' | 'diagnostics' | null;
const titles = {
  projects: 'Project desk',
  midi: 'MIDI connections',
  presets: 'Preset browser',
  guide: 'Quick start',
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
    loop = useSyncExternalStore(i.loop.subscribe, i.loop.getSnapshot);
  const [panel, setPanel] = useState<Panel>(null),
    [view, setView] = useState<'perform' | 'design'>('perform'),
    [designSection, setDesignSection] = useState<'Mappings' | 'Oscillators'>('Oscillators');
  const [audio, setAudio] = useState<string>(i.audio.state),
    [starting, setStarting] = useState(false),
    [focused, setFocused] = useState(false);
  const [resetKey, setResetKey] = useState(0),
    [rec, setRec] = useState(false),
    [encoding, setEncoding] = useState(false),
    [lastWav, setLastWav] = useState<Blob | null>(null);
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
  const [notice, setNotice] = useState(i.startupMessage),
    [guideHint, setGuideHint] = useState(() => {
      try {
        return localStorage.getItem('chromaforge.guide') !== 'seen';
      } catch {
        return true;
      }
    });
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
    );
  const [baseline, setBaseline] = useState(() => JSON.stringify(pack()));
  const waveName = () =>
    fileStem(name) + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.wav';
  const saveWav = (blob: Blob) => {
    setLastWav(blob);
    download(blob, waveName());
    notify('Stereo WAV exported.');
  };
  const start = useCallback(async () => {
    setStarting(true);
    try {
      await i.audio.start();
      setAudio(i.audio.state);
      if (i.audio.state !== 'running')
        throw Error('Audio is suspended. Select Resume audio to try again.');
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
  const dismissHint = () => {
    setGuideHint(false);
    try {
      localStorage.setItem('chromaforge.guide', 'seen');
    } catch {
      /* Session-only preference. */
    }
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
    i.select(p);
    setResetKey((v) => v + 1);
  }
  const library = [...FACTORY_PRESETS, ...shelf],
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
  function save(copy = false) {
    try {
      const id = copy ? newId() : sessionId;
      const project = pack();
      storeSession(project, id);
      setBaseline(JSON.stringify(project));
      setSessionId(id);
      refresh();
      notify('Project saved on this device.');
      return true;
    } catch (e) {
      notify('Save failed. ' + errorText(e));
      return false;
    }
  }
  function restore(p: Project, id: string) {
    i.restore(p);
    setResetKey((v) => v + 1);
    setName(p.name);
    setController(p.controller);
    setBaseline(JSON.stringify(p));
    setSessionId(id);
    setPanel(null);
  }
  function projectOut() {
    try {
      download(
        new Blob([exportProject(pack())], { type: 'application/json' }),
        fileStem(name) + '.chromaforge.json',
      );
      notify('Project JSON exported.');
    } catch (e) {
      notify('Export failed. ' + errorText(e));
    }
  }
  function openSaved(id: string) {
    const p = readSession(id);
    restore(p, id);
    try {
      rememberSession(id);
      notify('Saved project opened.');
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
  const ready = audio === 'running',
    mode = loop.mode as string,
    isPlaying = mode !== 'stopped' && mode !== 'idle';
  async function transport() {
    try {
      if (isPlaying) i.loop.stop();
      else {
        await start();
        i.loop.play();
      }
    } catch (e) {
      notify(errorText(e));
    }
  }
  const stopAll = () => {
    i.panic();
    setResetKey((v) => v + 1);
    notify('All sound stopped.');
  };
  const presetDefault = library.find((p) => p.id === patch.id) || FACTORY_PRESETS[0];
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
        </nav>
        <div className="mast-actions">
          <button className="project-button" onClick={() => setPanel('projects')}>
            <FolderOpen /> Project <ChevronDown size={13} />
          </button>
          <button
            className="icon help"
            aria-label="Open quick start guide"
            title="Quick start"
            onClick={() => setPanel('guide')}
          >
            <BookOpen />
          </button>
        </div>
      </header>
      <main>
        <div className="workspace-top">
          <div className="title-group">
            <span className="section-dash" />
            <h2>{view === 'design' && !focused ? 'Sound design' : 'Performance console'}</h2>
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
        <section className="command-bar" aria-label="Instrument controls">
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
              className={'icon play ' + (isPlaying ? 'selected' : '')}
              aria-label={isPlaying ? 'Stop phrase playback' : 'Play phrase'}
              title={isPlaying ? 'Stop phrase playback' : 'Play phrase'}
              onClick={() => void transport()}
            >
              {isPlaying ? <Square size={15} /> : <Play size={16} />}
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
        {view === 'design' && !focused ? (
          <section className="rack designer">
            <SoundDesigner
              key={designSection}
              patch={patch}
              defaults={presetDefault}
              onControl={i.control}
              onChange={i.edit}
              section={designSection}
            />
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
        <Keyboard
          emit={i.live}
          release={i.release}
          active={tele.notes}
          enabled={ready}
          canType={!panel}
          notify={notify}
          resetKey={resetKey}
          settings={controller}
          onSettingsChange={setController}
          bendRange={patch.bendRange}
        />
        {!focused && (
          <>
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
            <LoopPanel
              looper={i.loop}
              startAudio={start}
              notify={notify}
              bendRange={patch.bendRange}
            />
          </>
        )}
        <footer className="statusbar">
          <span className={'sys ' + (ready ? 'ready' : '')}>
            <i />
            {ready ? 'Audio online' : 'Audio ' + (audio === 'off' ? 'offline' : audio)}
          </span>
          <span>{i.audio.sampleRate ? i.audio.sampleRate / 1000 + ' kHz' : '— kHz'}</span>
          <span>{tele.count} voices</span>
          <button onClick={() => setPanel('diagnostics')}>
            <Activity size={13} /> Diagnostics
          </button>
        </footer>
        {guideHint && !focused && (
          <div className="first-tip">
            <KeyboardMusic size={16} />
            <span>
              <b>First session?</b> Start audio, then play A–L for notes or 1–8 for chords.
            </span>
            <button onClick={() => setPanel('guide')}>Guide</button>
            <button aria-label="Dismiss first session hint" onClick={dismissHint}>
              ×
            </button>
          </div>
        )}
      </main>
      {panel && (
        <Dialog title={titles[panel]} onClose={() => setPanel(null)}>
          {panel === 'midi' && <MidiPanel manager={i.midi} />}
          {panel === 'presets' && (
            <PresetManager
              patch={patch}
              userPresets={shelf}
              onChange={choose}
              onUserPresetsChange={setShelf}
              onClose={() => setPanel(null)}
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
                  F, G, H, and J. W, E, T, Y, and U play the black keys. Hold 1–8 for chords. Choose
                  Pads to change their root and scale.
                </li>
                <li>
                  <strong>Connect MIDI.</strong> Open the instrument in its own HTTPS Chrome or Edge
                  tab, allow MIDI, and choose your input. Use MIDI Learn to assign a knob.
                </li>
                <li>
                  <strong>Shape the sound.</strong> Drag the spectral field to move two parameters.
                  Use the virtual pitch wheel, modulation, pressure and sustain under the keyboard.
                  Open Virtual faders to assign eight controls for a take.
                </li>
                <li>
                  <strong>Capture an idea.</strong> Record into Phrase looper to edit and overdub.
                  Export MIDI sends a recorded phrase to your DAW. Record WAV captures the stereo
                  mix until you select Finish WAV.
                </li>
              </ol>
              <p>
                Use Panic or Escape to cut all sound. Project saves your session on this device and
                exports a portable JSON backup.
              </p>
              <button
                className="primary"
                onClick={() => {
                  dismissHint();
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
                      ? 'https://github.com/CyberBASSLord-666/CHROMAFORGE/releases/tag/v' + version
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
