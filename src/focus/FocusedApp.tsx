import { lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDownToLine, AudioLines, BookOpen, Cable, Circle, FolderOpen, Headphones, Plus, Save, ShieldCheck, SlidersHorizontal, Square, Volume2, X } from 'lucide-react';
import type { Instrument } from '../instrument';
import { FACTORY_PRESETS } from '../model/presets';
import { loadUserPresets, serializeProject, type Project } from '../model/project';
import { defaultControllerSettings, type KeyboardSettings } from '../model/controller';
import type { ControlTarget, Patch } from '../model/types';
import { emptyPhrase } from '../loop/phrase';
import { encodeMidiFile } from '../loop/midiFile';
import { LoopPanel } from '../loop/LoopPanel';
import { PhraseEditor } from '../editor/PhraseEditor';
import { CapturePanel } from '../capture/CapturePanel';
import { Stage } from '../stage/Stage';
import { Keyboard } from '../ui/Keyboard';
import { Macros } from '../ui/Macros';
import { Dialog } from '../ui/Dialog';
import { DesktopDownload } from '../ui/DesktopDownload';
import { OptionalPanelBoundary } from '../ui/OptionalPanelBoundary';
import { WavReceipt } from '../ui/WavReceipt';
import { storeLastWav, wavStorageError, type SavedWav } from '../ui/wavRecovery';
import { download, fileStem } from '../ui/Sessions';
import { workspaceShortcut } from '../ui/workspaceShortcut';
import { workspaceURL } from '../workspace';
import { Learning } from '../learn/Learning';
import { reportLearnAction, type LearnDestination } from '../learn/model';
import { FocusSounds } from './FocusSounds';
import { SketchShelf } from './SketchShelf';
import { clearFocusedDraft, createSketch, loadFocusedDraft, parseSketch, rememberSketch, saveFocusedDraft, saveSketch, sketchFile, type FocusedDraft, type LoadedSketch, type OpenedSketch } from './sketch';
import './focus.css';
import { version } from '../../package.json';

const SoundDesigner = lazy(() => import('../design/Editor').then(m => ({ default: m.SoundDesigner })));
const MidiPanel = lazy(() => import('../midi/MidiPanel').then(m => ({ default: m.MidiPanel })));
const ArpPanel = lazy(() => import('../arp/ArpPanel').then(m => ({ default: m.ArpPanel })));
const Recordings = lazy(() => import('../ui/Recordings').then(m => ({ default: m.Recordings })));
const Handbook = lazy(() => import('../ui/Handbook').then(m => ({ default: m.Handbook })));
type Panel = 'sounds' | 'sketches' | 'midi' | 'design' | 'handbook' | null;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function TempoControl({ value, disabled, onChange }: { value: number; disabled: boolean; onChange: (value: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  function commit() {
    const next = Number(text);
    if (text.trim() && Number.isFinite(next)) onChange(Math.min(300, Math.max(30, Math.round(next))));
    else setText(String(value));
  }
  return <label className="focus-tempo">Tempo<input aria-label="Tempo in BPM" type="number" min="30" max="300" step="1" value={text} disabled={disabled} onChange={event => setText(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') { commit(); event.currentTarget.blur(); } }} /><span>BPM</span></label>;
}

/** One instrument, one short phrase, and standard files for the next session. */
export function FocusedApp({ instrument: i, takeStartupCommand }: {
  instrument: Instrument; takeStartupCommand: () => boolean;
}) {
  const patch = useSyncExternalStore(i.subscribe, i.getPatch);
  const loop = useSyncExternalStore(i.loop.subscribe, i.loop.getSnapshot);
  const midi = useSyncExternalStore(i.midi.subscribe, i.midi.getSnapshot);
  useSyncExternalStore(i.arp.subscribe, i.arp.getSnapshot);
  const [name, setName] = useState(i.initialSession?.project.name ?? 'Untitled sketch');
  const [currentId, setCurrentId] = useState<string | null>(i.initialSession?.id ?? null);
  const [controller, setController] = useState<KeyboardSettings>(i.initialSession?.project.controller ?? defaultControllerSettings());
  const [panel, setPanel] = useState<Panel>(null);
  const [designSection, setDesignSection] = useState<'Oscillators' | 'Mappings'>('Oscillators');
  const [learnOpen, setLearnOpen] = useState(false);
  const [handbookQuery, setHandbookQuery] = useState('');
  const [recordingsOpen, setRecordingsOpen] = useState(false);
  const [arpOpen, setArpOpen] = useState(false);
  const [audioState, setAudioState] = useState(i.audio.state);
  const [recording, setRecording] = useState(i.audio.recording);
  const [resetKey, setResetKey] = useState(0);
  const [message, setMessage] = useState(i.startupMessage);
  const [saveBusy, setSaveBusy] = useState(false);
  const [shelfBusy, setShelfBusy] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [renderProgress, setRenderProgress] = useState<number | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [recordStarting, setRecordStarting] = useState(false);
  const [lastWav, setLastWav] = useState<SavedWav | null>(null);
  const [wavOpen, setWavOpen] = useState(false);
  const [wavStorage, setWavStorage] = useState<'saving' | 'saved' | 'unavailable'>('saving');
  const [wavProblem, setWavProblem] = useState('');
  const [telemetry, setTelemetry] = useState({ peak: 0, notes: new Set<number>() });
  const [userPresets] = useState(() => { try { return loadUserPresets(); } catch { return []; } });
  const notify = useCallback((text: string) => setMessage(text), []);
  const active = useRef(true), saving = useRef(false), renderAbort = useRef<AbortController | null>(null);
  const shelfWorking = useRef(false), recoveryWorking = useRef(false), workspaceGeneration = useRef(0);
  const recordingOperation = useRef(false);
  const selectedId = useRef(currentId); selectedId.current = currentId;
  const auditionOwner = useRef(Symbol('focused-audition'));
  const wavRevision = useRef(0), wavContext = useRef({ name, time: 0 });
  const ready = audioState === 'running';
  const writingPhrase = ['armed', 'count-in', 'recording', 'overdubbing'].includes(loop.mode);
  const rendering = renderProgress !== null;
  const replaceBlocked = writingPhrase ? 'Stop phrase recording before replacing or exporting the sketch.'
    : recording || finishing || recordStarting ? 'Finish the live WAV recording first.'
      : rendering ? 'Wait for the WAV render, or cancel it first.' : '';

  // Ignore MIDI activity and arp playback notifications when constructing a save.
  // The sample-bank serializer already caches immutable PCM; it runs on a save
  // or a debounced draft, never on the meter animation's refresh interval.
  const midiSettings = JSON.stringify(i.midi.exportSettings());
  const arpSettings = JSON.stringify(i.arp.getSettings());
  const project = useMemo(() => createSketch({ name: name.trim() ? name : 'Untitled sketch', patch, phrase: loop.phrase, controller,
    midi: JSON.parse(midiSettings), arp: JSON.parse(arpSettings) }),
  [name, patch, loop.phrase, controller, midiSettings, arpSettings]);
  const current = useRef(project); current.current = project;
  const [baseline, setBaseline] = useState(project);
  const dirty = project !== baseline;
  const dirtyRef = useRef(dirty); dirtyRef.current = dirty;
  const [openedRevision, setOpenedRevision] = useState(0);
  const openAsDirty = useRef(false);
  useLayoutEffect(() => {
    if (openedRevision && !openAsDirty.current) setBaseline(current.current);
  }, [openedRevision]);

  const [draftReady, setDraftReady] = useState(false);
  const [recovery, setRecovery] = useState<FocusedDraft | null>(null);
  const [draftStatus, setDraftStatus] = useState('Checking recovery…');
  const draftToken = useRef<FocusedDraft | undefined>(undefined);
  const draftQueue = useRef<Promise<void>>(Promise.resolve());
  const draftEpoch = useRef(0);
  useEffect(() => {
    let alive = true;
    void loadFocusedDraft().then(async draft => {
      if (!alive) return;
      if (draft && serializeProject(draft.project) !== serializeProject(current.current)) {
        setRecovery(draft); setDraftStatus('A recoverable sketch is waiting.');
        return;
      }
      if (draft) await clearFocusedDraft(draft);
      if (alive) { setDraftReady(true); setDraftStatus('Automatic recovery ready'); }
    }).catch(error => {
      if (alive) {
        setDraftStatus('Automatic recovery paused');
        notify('A recovery draft could not be read. It has been retained. Save or export your work manually. ' + errorText(error));
      }
    });
    return () => { alive = false; };
  }, [notify]);

  useEffect(() => {
    const epoch = ++draftEpoch.current;
    if (!draftReady || !dirty || writingPhrase) return;
    setDraftStatus('Unsaved changes · recovery pending');
    const timer = window.setTimeout(() => {
      draftQueue.current = draftQueue.current.catch(() => {}).then(async () => {
        if (!active.current || epoch !== draftEpoch.current) return;
        setDraftStatus('Saving recovery draft…');
        try {
          const previous = draftToken.current;
          const token = await saveFocusedDraft(project, currentId);
          draftToken.current = token;
          // A draft recovered from another tab remains durable until this tab's
          // replacement is committed. Never clear a newer revision in that tab.
          if (previous && previous.draftId !== token.draftId)
            await clearFocusedDraft(previous).catch(error => notify('The recovered copy was retained. ' + errorText(error)));
          if (active.current && epoch === draftEpoch.current) setDraftStatus('Recovery draft saved · save your sketch to keep it');
        } catch (error) {
          if (active.current && epoch === draftEpoch.current) {
            setDraftStatus('Recovery unavailable · save or export your sketch');
            notify('Your current sketch is still open. Automatic recovery failed: ' + errorText(error));
          }
        }
      });
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [project, currentId, dirty, draftReady, writingPhrase, notify]);

  function clearCurrentDraft() {
    ++draftEpoch.current;
    // Enqueue cleanup before any new workspace draft. Waiting here would leave
    // an async gap in which a stale open could replace newly recorded work.
    const cleanup = draftQueue.current.catch(() => {}).then(async () => {
      const token = draftToken.current;
      if (token) {
        await clearFocusedDraft(token);
        if (draftToken.current === token) draftToken.current = undefined;
      }
    });
    draftQueue.current = cleanup;
    return cleanup;
  }
  const hasUnstoredWav = Boolean(lastWav && wavStorage !== 'saved');
  useEffect(() => {
    if (!dirty && !writingPhrase && !recording && !finishing && !rendering && !hasUnstoredWav) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, writingPhrase, recording, finishing, rendering, hasUnstoredWav]);

  async function openSketch(loaded: OpenedSketch, recovered = false) {
    if (saving.current) throw Error('Wait for the sketch save to finish.');
    if (i.audio.recording || renderAbort.current || ['armed', 'count-in', 'recording', 'overdubbing'].includes(i.loop.getSnapshot().mode))
      throw Error('Finish the recording or export before opening another sketch.');
    const validated = parseSketch(loaded.project);
    // All replacement state changes are synchronous. Cleanup is ordered after
    // the old draft write, while the new workspace cannot be replaced late.
    i.restore(validated);
    ++workspaceGeneration.current;
    selectedId.current = loaded.id;
    try { rememberSketch(loaded.id); }
    catch (error) { notify('Sketch opened, but the last-opened selection could not be stored. ' + errorText(error)); }
    if (!recovered) void clearCurrentDraft().catch(error => notify('The previous recovery draft was retained. ' + errorText(error)));
    openAsDirty.current = recovered || !loaded.id;
    setName(validated.name); setCurrentId(loaded.id); setController(validated.controller);
    setOpenedRevision(value => value + 1); setResetKey(value => value + 1);
    setPanel(null);
    if (recovered) { setBaseline({ ...validated }); setDraftStatus('Recovered · save your sketch to keep it'); }
    else if (loaded.id) setDraftStatus('Saved sketch opened');
    if (loaded.recoveryMessage) notify(loaded.recoveryMessage);
  }
  function savedSketch(loaded: LoadedSketch) {
    selectedId.current = loaded.id;
    setCurrentId(loaded.id);
    if (serializeProject(current.current) === serializeProject(loaded.project)) {
      setBaseline(current.current);
      void clearCurrentDraft().catch(error => notify('Sketch saved; its recovery draft was retained. ' + errorText(error)));
      setDraftStatus('Sketch saved on this device');
    }
    reportLearnAction('project-saved');
  }
  async function commitSketch(snapshot: Project, copy = false) {
    if (saving.current) throw Error('A sketch save is already in progress.');
    if (!name.trim()) throw Error('Give your sketch a name before saving.');
    if (replaceBlocked) throw Error(replaceBlocked);
    const generation = workspaceGeneration.current;
    saving.current = true; setSaveBusy(true);
    try {
      const loaded = await saveSketch(snapshot, copy ? undefined : selectedId.current ?? undefined,
        () => active.current && generation === workspaceGeneration.current);
      if (!active.current || generation !== workspaceGeneration.current)
        throw Error('The previous sketch was saved separately. Your current sketch remains open.');
      return loaded;
    } finally { saving.current = false; if (active.current) setSaveBusy(false); }
  }
  async function save(copy = false) {
    if (shelfWorking.current || recoveryWorking.current) return false;
    try {
      const loaded = await commitSketch(current.current, copy);
      savedSketch(loaded); notify('Saved “' + loaded.project.name + '”. Export a sketch file for a separate backup.');
      return true;
    } catch (error) { notify('Could not save the sketch. ' + errorText(error)); return false; }
  }
  async function newSketch() {
    if (shelfWorking.current || saving.current || recoveryWorking.current) return;
    if (replaceBlocked) { notify(replaceBlocked); return; }
    if (dirtyRef.current && !window.confirm('Start a new sketch? Save or export first if you want to keep the current changes.')) return;
    try { await openSketch({ id: null, project: createSketch({ name: 'Untitled sketch', patch: i.getPatch(), phrase: emptyPhrase(), controller }) }); }
    catch (error) { notify(errorText(error)); }
  }
  async function resolveRecovery(restore: boolean) {
    if (!recovery || saving.current || recoveryWorking.current) return;
    if (restore && dirtyRef.current && !window.confirm('Restore the recovery draft? Save or export your current changes first if you want to keep them.')) return;
    recoveryWorking.current = true; setRecoveryBusy(true);
    try {
      if (restore) {
        await openSketch(recovery, true);
        draftToken.current = recovery;
      } else await clearFocusedDraft(recovery);
      setRecovery(null); setDraftReady(true);
      if (!restore) setDraftStatus('Automatic recovery ready');
    } catch (error) { notify('The recovery draft has been retained. ' + errorText(error)); }
    finally { recoveryWorking.current = false; setRecoveryBusy(false); }
  }

  const startAudio = useCallback(async () => {
    await i.audio.start();
    if (i.audio.state === 'running') reportLearnAction('audio-ready');
  }, [i]);
  const stopAudition = useCallback(() => i.audio.stopAudition(auditionOwner.current), [i]);
  const onControl = useCallback((target: ControlTarget, value: number) => {
    i.control(target, value); reportLearnAction('patch-edited');
  }, [i]);
  const visuals = useCallback(() => i.audio.getVisuals(), [i]);
  function panic() { i.panic(); setResetKey(value => value + 1); }
  function chooseSound(next: Patch) {
    if (replaceBlocked) { notify(replaceBlocked); return; }
    stopAudition(); i.select(next); setResetKey(value => value + 1);
  }
  const persistWav = useCallback((take: SavedWav, revision: number) => {
    setWavStorage('saving'); setWavProblem('');
    const context = wavContext.current;
    void storeLastWav(take, 'Live performance', context.name, context.time).then(entry => {
      if (!active.current || revision !== wavRevision.current) return;
      setLastWav({ ...take, id: entry.id }); setWavStorage('saved');
    }, error => {
      if (!active.current || revision !== wavRevision.current) return;
      setWavStorage('unavailable'); setWavProblem(wavStorageError(error));
    });
  }, []);
  const presentWav = useCallback((blob: Blob, filename: string, sketchName: string) => {
    const take = { blob, name: filename }, revision = ++wavRevision.current;
    wavContext.current = { name: sketchName, time: Math.max(Date.now(), wavContext.current.time + 1) };
    setLastWav(take); setWavOpen(true); persistWav(take, revision); reportLearnAction('wav-exported');
  }, [persistWav]);
  useEffect(() => {
    active.current = true;
    const refresh = () => { setAudioState(i.audio.state); setRecording(i.audio.recording); };
    i.audio.onStateChange = refresh;
    i.audio.onError = notify;
    i.audio.onRecordingLimit = blob => {
      presentWav(blob, fileStem(current.current.name) + '-live.wav', current.current.name);
      notify('The recording reached its size limit. Your completed WAV is ready.');
    };
    refresh();
    return () => {
      active.current = false; renderAbort.current?.abort(); ++draftEpoch.current;
      i.audio.onStateChange = undefined; i.audio.onError = undefined; i.audio.onRecordingLimit = undefined;
      stopAudition();
    };
  }, [i, notify, presentWav, stopAudition]);
  useEffect(() => {
    if (!ready) { setTelemetry({ peak: 0, notes: new Set() }); return; }
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      const frame = i.audio.getVisuals();
      const notes = new Set(frame.voices.filter(voice => voice.level > .015).map(voice => voice.note));
      setTelemetry(previous => {
        const same = notes.size === previous.notes.size && [...notes].every(note => previous.notes.has(note));
        return { peak: frame.peak, notes: same ? previous.notes : notes };
      });
    };
    const timer = window.setInterval(tick, 100);
    return () => window.clearInterval(timer);
  }, [i, ready]);
  useEffect(() => { if (midi.status === 'connected') reportLearnAction('midi-connected'); }, [midi.status]);
  useEffect(() => { if (midi.received) reportLearnAction('midi-message'); }, [midi.received, midi.lastActivity]);
  const previousMode = useRef(loop.mode);
  useEffect(() => {
    if (loop.mode === 'playing') reportLearnAction('loop-played');
    if (['recording', 'overdubbing'].includes(previousMode.current) && !['recording', 'overdubbing'].includes(loop.mode) && loop.phrase.layers.length)
      reportLearnAction('loop-recorded');
    previousMode.current = loop.mode;
  }, [loop.mode, loop.phrase.layers.length]);

  const saveAction = useRef(save); saveAction.current = save;
  useEffect(() => {
    if (takeStartupCommand()) setPanel('sounds');
    const key = (event: KeyboardEvent) => {
      if (saving.current || shelfWorking.current || recoveryWorking.current) {
        if (workspaceShortcut(event, 'KeyK') || workspaceShortcut(event, 'KeyS')) event.preventDefault();
        return;
      }
      if (workspaceShortcut(event, 'KeyK')) { event.preventDefault(); setPanel('sounds'); }
      if (workspaceShortcut(event, 'KeyS')) { event.preventDefault(); void saveAction.current(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [takeStartupCommand]);

  async function renderWav() {
    if (replaceBlocked || !loop.phrase.layers.length || renderAbort.current) return;
    const snapshot = current.current;
    const abort = new AbortController(); renderAbort.current = abort;
    setRenderProgress(0); stopAudition(); i.loop.stop();
    try {
      const { renderPhraseWav } = await import('./handoff');
      const blob = await renderPhraseWav(i.audio, snapshot, { signal: abort.signal,
        onProgress: progress => { if (active.current) setRenderProgress(progress); } });
      if (active.current && !abort.signal.aborted)
        presentWav(blob, fileStem(snapshot.name) + '-' + snapshot.phrase.bpm + 'bpm.wav', snapshot.name);
    } catch (error) { if (!abort.signal.aborted) notify('The WAV could not be rendered. ' + errorText(error)); }
    finally { renderAbort.current = null; if (active.current) setRenderProgress(null); }
  }
  async function recordLive() {
    if (recordingOperation.current || finishing || rendering || (writingPhrase && !i.audio.recording)) return;
    recordingOperation.current = true;
    const generation = workspaceGeneration.current;
    try {
      if (i.audio.recording) {
        setFinishing(true);
        const blob = await i.audio.stopRecording();
        if (active.current) presentWav(blob, fileStem(current.current.name) + '-live.wav', current.current.name);
      } else {
        setRecordStarting(true);
        await startAudio();
        if (!active.current || generation !== workspaceGeneration.current) return;
        if (renderAbort.current || ['armed', 'count-in', 'recording', 'overdubbing'].includes(i.loop.getSnapshot().mode))
          throw Error('Finish phrase recording or rendering before starting a live WAV.');
        stopAudition(); i.audio.startRecording('pcm24');
      }
    } catch (error) { notify('Live recording could not finish. ' + errorText(error)); }
    finally {
      recordingOperation.current = false;
      if (active.current) { setFinishing(false); setRecordStarting(false); }
    }
  }
  function exportMidi() {
    if (replaceBlocked || !loop.phrase.layers.length) return;
    try {
      download(new Blob([encodeMidiFile(i.loop.save(), patch.bendRange)], { type: 'audio/midi' }), fileStem(name) + '-' + loop.phrase.bpm + 'bpm.mid');
      reportLearnAction('midi-exported');
      notify('MIDI download requested. Keep the WAV alongside it for the CHROMAFORGE sound.');
    } catch (error) { notify(errorText(error)); }
  }
  function exportSketch() {
    if (replaceBlocked) return;
    if (!name.trim()) { notify('Give your sketch a name before exporting.'); return; }
    try {
      download(sketchFile(current.current), fileStem(name) + '.chromaforge-sketch.json');
      reportLearnAction('project-exported'); notify('Sketch download requested. Check your browser’s downloads.');
    } catch (error) { notify(errorText(error)); }
  }
  function navigateLearn(destination: LearnDestination) {
    setLearnOpen(false);
    if (destination === 'projects') { setPanel('sketches'); return; }
    if (destination === 'presets') { setPanel('sounds'); return; }
    if (destination === 'midi') { setPanel('midi'); reportLearnAction('midi-opened'); return; }
    if (destination === 'recordings') { setRecordingsOpen(true); return; }
    setPanel(null);
    const target = document.getElementById(destination === 'handoff' ? 'focus-export'
      : ['loop', 'capture', 'piano-roll'].includes(destination) ? 'focus-capture' : 'focus-play');
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' }); target?.focus({ preventScroll: true });
  }
  const defaults = FACTORY_PRESETS.find(value => value.id === patch.id) ?? FACTORY_PRESETS[0];
  const phraseNotes = loop.phrase.layers.reduce((count, layer) => count + layer.events.filter(item => item.event.type === 'noteOn').length, 0);
  const modalOpen = Boolean(panel || learnOpen || wavOpen || recordingsOpen);
  return (
    <div className="focused-instrument">
      <a className="focus-skip" href="#focus-play">Skip to instrument</a>
      <header className="focus-header">
        <div className="focus-brand"><img src="./prism.svg" alt="" width="34" height="34" /><div><h1>CHROMA<span>FORGE</span></h1><p>PLAY. CAPTURE. EXPORT.</p></div></div>
        <nav aria-label="Instrument workflow"><a href="#focus-play">01 <span>Play</span></a><a href="#focus-capture">02 <span>Capture</span></a><a href="#focus-export">03 <span>Export</span></a></nav>
        <div className="focus-header-actions"><button disabled={saveBusy || recoveryBusy} onClick={() => setPanel('sketches')}><FolderOpen size={16} />Sketches</button><button aria-label="Learn" onClick={() => setLearnOpen(true)}><BookOpen size={16} />Learn</button></div>
      </header>
      <main className="focus-main" inert={recoveryBusy || shelfBusy}>
        <div className="focus-title-row"><div><label htmlFor="focus-name">YOUR NEXT IDEA</label><input id="focus-name" aria-label="Sketch name" value={name} maxLength={96} onChange={event => setName(event.target.value)} /><p><span className={'focus-save-dot' + (dirty ? ' dirty' : '')} />{dirty ? draftStatus : currentId ? 'Saved on this device' : 'A sound, a phrase, somewhere to go.'}</p></div><button className="focus-save" onClick={() => void save()} disabled={saveBusy || Boolean(replaceBlocked) || !name.trim()}><Save size={16} />{saveBusy ? 'Saving…' : 'Save sketch'}</button></div>
        {message && <div className="focus-notice" role="status"><span>{message}</span><button className="icon" aria-label="Dismiss message" onClick={() => setMessage('')}><X size={16} /></button></div>}
        {recovery && <aside className="focus-recovery" aria-label="Recover sketch"><div><strong>Pick up your unfinished idea</strong><p>“{recovery.project.name}” has a recovery draft. Your named sketches are still available.</p></div><button disabled={Boolean(replaceBlocked)} onClick={() => void resolveRecovery(true)}>Restore draft</button><button disabled={Boolean(replaceBlocked)} onClick={() => void resolveRecovery(false)}>Discard draft</button></aside>}
        <section id="focus-play" className="focus-section focus-play" tabIndex={-1} aria-labelledby="focus-play-title">
          <div className="focus-section-head"><div className="focus-section-label"><span>01</span><h2 id="focus-play-title">Find your sound.</h2></div><div className="focus-audio-actions"><button className={ready ? 'focus-audio-ready' : 'focus-primary'} onClick={() => void startAudio().catch(error => notify(errorText(error)))} disabled={audioState === 'starting'}><Volume2 size={16} />{ready ? 'Audio ready' : audioState === 'starting' ? 'Starting…' : audioState === 'suspended' || audioState === 'interrupted' ? 'Resume audio' : 'Start audio'}</button><button onClick={() => { setPanel('midi'); reportLearnAction('midi-opened'); void i.midi.connect(); }}><Cable size={16} />{midi.status === 'connected' ? 'MIDI connected' : 'Connect MIDI'}</button><button onClick={panic} title="Release all notes and stop playback">Panic</button></div></div>
          <div className="focus-sound-strip"><div><span className="focus-eyebrow">CURRENT SOUND</span><h3>{patch.name}</h3></div><div className="focus-sound-actions"><button onClick={() => setPanel('sounds')} disabled={Boolean(replaceBlocked)}><Headphones size={16} />Browse sounds</button><button className="focus-quiet" onClick={() => { setDesignSection('Oscillators'); setPanel('design'); }} disabled={Boolean(replaceBlocked)}><SlidersHorizontal size={15} />Edit sound</button></div></div>
          {i.audio.recordedSoundState !== 'ready' && <p className="focus-sample-status" role="status">{i.audio.recordedSoundMessage}{i.audio.recordedSoundState === 'error' && <button onClick={() => i.audio.retryRecordedSound()}>Retry sound</button>}</p>}
          <div className="focus-performance"><Stage patch={patch} getVisuals={visuals} readAnalysis={i.audio.readMasterAnalysis} releaseAnalysis={i.audio.releaseMasterAnalysis} onControl={onControl} onVisualChange={change => i.edit({ ...patch, visual: { ...patch.visual, ...change } })} /><Macros patch={patch} defaults={defaults} onControl={onControl} onMap={() => { setDesignSection('Mappings'); setPanel('design'); }} peak={telemetry.peak} volume={patch.volume} /></div>
          <Keyboard emit={i.live} release={i.release} active={telemetry.notes} enabled={ready} canType={!modalOpen} notify={notify} resetKey={resetKey} settings={controller} onSettingsChange={setController} bendRange={patch.bendRange} />
          <p className="focus-play-hint">Play with computer keys, touch, or a MIDI controller. Shape the sound with four macros or the color field.</p>
        </section>
        <section id="focus-capture" className="focus-section focus-capture" tabIndex={-1} aria-labelledby="focus-capture-title">
          <div className="focus-section-head"><div className="focus-section-label"><span>02</span><h2 id="focus-capture-title">Keep the good part.</h2></div><CapturePanel scope="instrument" instrument={i} notify={notify} onSaveCopy={() => save(true)} onCapture={(sound, phrase) => { if (rendering || finishing || recordStarting) throw Error('Finish the current export first.'); i.panic(); i.edit(sound); i.loop.load(phrase); setResetKey(value => value + 1); }} /></div>
          <p className="focus-section-intro">Record a short phrase, build a few layers, or recall what you just played.</p>
          <TempoControl value={loop.phrase.bpm} disabled={Boolean(replaceBlocked)} onChange={value => i.loop.setTempo(value)} />
          <fieldset className="focus-transport-lock" disabled={rendering || finishing || recordStarting || recording}><LoopPanel looper={i.loop} startAudio={startAudio} notify={notify} bendRange={patch.bendRange} /><PhraseEditor looper={i.loop} notify={notify} audio={i.audio} patch={patch} /></fieldset>
          <details className="focus-arp" onToggle={event => setArpOpen(event.currentTarget.open)}><summary>Arpeggiator <span>Turn held notes into a pattern</span></summary>{arpOpen && <OptionalPanelBoundary name="Arpeggiator"><ArpPanel instrument={i} /></OptionalPanelBoundary>}</details>
        </section>
        <section id="focus-export" className="focus-section focus-export" tabIndex={-1} aria-labelledby="focus-export-title">
          <div className="focus-section-head"><div className="focus-section-label"><span>03</span><h2 id="focus-export-title">Take it from here.</h2></div><span className="focus-phrase-meta">{phraseNotes ? `${loop.phrase.bars} ${loop.phrase.bars === 1 ? 'bar' : 'bars'} · ${loop.phrase.bpm} BPM · ${phraseNotes} ${phraseNotes === 1 ? 'note' : 'notes'}` : 'Capture a phrase to export audio and MIDI'}</span></div>
          <div className="focus-export-grid"><article><span className="focus-file-type">WAV</span><h3>The sound you made</h3><p>Render your phrase as stereo 24-bit audio, including its effects and release tail.</p><button className="focus-primary" disabled={Boolean(replaceBlocked) || !phraseNotes} onClick={() => void renderWav()}><AudioLines size={16} />Render phrase WAV</button></article><article><span className="focus-file-type">MIDI</span><h3>The notes you can change</h3><p>Carry notes, timing and supported expression into an instrument in your DAW.</p><button disabled={Boolean(replaceBlocked) || !phraseNotes} onClick={exportMidi}><ArrowDownToLine size={16} />Export MIDI</button></article><article><span className="focus-file-type">SKETCH</span><h3>The idea, ready to reopen</h3><p>Keep your sound, phrase and controller settings together in one portable file.</p><button disabled={Boolean(replaceBlocked)} onClick={exportSketch}><ArrowDownToLine size={16} />Export sketch</button></article></div>
          {rendering && <div className="focus-render" role="status"><progress max="1" value={renderProgress ?? 0} aria-label="WAV render progress" /><span>Rendering phrase… {Math.round((renderProgress ?? 0) * 100)}%</span><button onClick={() => renderAbort.current?.abort()}>Cancel render</button></div>}
          <div className="focus-record-row"><div><strong>Playing freely?</strong><span>Record a live WAV without building a phrase.</span></div><button className={recording ? 'focus-recording' : ''} disabled={rendering || finishing || recordStarting || (writingPhrase && !recording)} onClick={() => void recordLive()}>{recording ? <Square size={14} /> : <Circle size={14} />}{recordStarting ? 'Starting WAV…' : finishing ? 'Finishing WAV…' : recording ? 'Stop WAV recording' : 'Record live WAV'}</button>{lastWav && <button onClick={() => setWavOpen(true)}>Last WAV</button>}<button onClick={() => setRecordingsOpen(true)}>Recordings</button></div>
          <p className="focus-export-note"><ShieldCheck size={14} />Listen before handing off. A local save stays in this browser; downloaded files give you a separate copy.</p>
        </section>
      </main>
      <footer className="focus-footer"><span>Made for the moment an idea arrives.</span><div><button onClick={() => { setHandbookQuery(''); setPanel('handbook'); }}>Handbook</button><DesktopDownload>Download app</DesktopDownload><a href={workspaceURL(window.location.href, 'legacy')}>Legacy workspace</a><span className="focus-version">v{version}</span></div></footer>
      <Learning scope="instrument" libraryOpen={learnOpen} onLibraryChange={setLearnOpen} onNavigate={navigateLearn} audioRunning={ready} onHandbook={query => { setLearnOpen(false); setHandbookQuery(query ?? ''); setPanel('handbook'); }} />
      {panel === 'sounds' && <Dialog title="Find a sound" onClose={() => { stopAudition(); setPanel(null); }}><FocusSounds patch={patch} onChange={chooseSound} userPresets={userPresets} onAudition={sound => i.audio.audition(sound, undefined, auditionOwner.current)} onStopAudition={stopAudition} disabled={Boolean(replaceBlocked)} /></Dialog>}
      {panel === 'sketches' && <Dialog title="Your sketches" onClose={() => { if (!shelfWorking.current && !saving.current) setPanel(null); }}><button className="focus-new-sketch" disabled={Boolean(replaceBlocked) || shelfBusy || saveBusy} onClick={() => void newSketch()}><Plus size={16} />New sketch</button><SketchShelf project={project} nameValue={name} currentId={currentId} onNameChange={setName} onOpen={openSketch} onSaved={savedSketch} onSave={commitSketch} externalBusy={saveBusy} onBusyChange={busy => { shelfWorking.current = busy; setShelfBusy(busy); }} isDirty={() => dirtyRef.current} replaceBlocked={replaceBlocked} notify={notify} /><p className="focus-legacy-help">Opening an existing song? <a href={workspaceURL(window.location.href, 'legacy')}>Use the legacy workspace</a> for Studio and Timeline projects.</p></Dialog>}
      {panel === 'midi' && <Dialog title="MIDI connection" onClose={() => setPanel(null)}><OptionalPanelBoundary name="MIDI controls"><MidiPanel manager={i.midi} recorded={!!patch.recordedBank} /></OptionalPanelBoundary></Dialog>}
      {panel === 'design' && <Dialog title="Shape your sound" onClose={() => { stopAudition(); setPanel(null); }}><OptionalPanelBoundary name="Sound designer"><SoundDesigner patch={patch} defaults={defaults} section={designSection} onControl={onControl} onChange={value => { i.edit(value); reportLearnAction('patch-edited'); }} auditionSample={(sound, key, velocity) => i.audio.audition(sound, { bpm: 100, notes: [{ note: key, velocity: velocity / 127, start: 0, length: 1 }] }, auditionOwner.current)} stopSampleAudition={stopAudition} /></OptionalPanelBoundary></Dialog>}
      {panel === 'handbook' && <Dialog title="CHROMAFORGE handbook" onClose={() => setPanel(null)}><OptionalPanelBoundary name="Handbook"><Handbook initialQuery={handbookQuery} onLearn={() => { setPanel(null); setLearnOpen(true); }} /></OptionalPanelBoundary></Dialog>}
      {wavOpen && lastWav && <WavReceipt take={lastWav} onClose={() => setWavOpen(false)} storage={wavStorage} storageError={wavProblem} savedHint="Saved in Recordings in this browser. Download the WAV to keep a separate copy." onRetry={() => persistWav(lastWav, wavRevision.current)} onRecordings={() => { setWavOpen(false); setRecordingsOpen(true); }} />}
      {recordingsOpen && <OptionalPanelBoundary name="Recordings"><Recordings onClose={() => setRecordingsOpen(false)} /></OptionalPanelBoundary>}
    </div>
  );
}
