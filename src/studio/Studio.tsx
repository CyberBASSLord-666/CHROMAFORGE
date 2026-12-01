import { StudioClipBatchEditor } from './StudioClipBatchEditor';
import { DrumRackPanel } from './DrumRackPanel';
import { TrackOrganizer } from '../ui/TrackOrganizer';
import { clonePatch } from '../model/userInstrument';
import { LinearArrangement, type ArrangementAudioProps } from './LinearArrangement';
import { linkedTimelineSeconds } from '../timeline/dsp';
import {MixAutomationEditor} from './MixAutomationEditor';
import {TrackMidiPanel} from './TrackMidiPanel';
import {SceneCapturePanel} from './SceneCapturePanel';
import { ClipLaunchButton } from './ClipLaunchButton';
import { ClipLaunchPanel } from './ClipLaunchPanel';
import { SceneFollowPanel } from './SceneFollowPanel';
import { StudioGroovePanel } from './StudioGroovePanel';
import type { Groove } from '../loop/groove';
import { MixCapturePanel } from './MixCapturePanel';
import { pruneDeviceAutomation } from './mixAutomation';
import { useMixCaptureStudio } from './useMixCaptureStudio';
import { appendSongScene } from './songTime';
import { nativeDemos } from './nativeDemos';
import { useTrackPages } from '../ui/TrackPages';
import { RoutingPanel, TrackRouting } from './RoutingPanel';
import type { MidiManager } from '../midi/manager';
import { FactorySoundSelect } from '../design/FactorySoundSelect';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  ChevronRight,
  Drum,
  Layers3,
  ListMusic,
  Music2,
  Play,
  Plus,
  SlidersHorizontal,
  Square,
  Trash2,
} from 'lucide-react';
import { reportLearnAction } from '../learn/model';
import type { Phrase, Bars } from '../loop/phrase';
import { newId, type Patch } from '../model/types';
import { FACTORY_PRESETS } from '../model/presets';
import type { StudioPlayback } from './playback';
import {
  ARRANGEMENT_LIMIT,
  stepBeats,
  ASSET_LIMIT,
  ASSET_POOL_CHARS,
  DRUM_ROWS,
  SCENE_LIMIT,
  TRACK_LIMIT,
  emptySteps,
  emptyStudio,
  moveStep,
  newTrack,
  parseStudio,
  removeScene,
  removeUnusedAssets,
  type StudioClip,
  type StudioState,
  type StudioTrack,
  type TrackKind,
} from './model';
import type { ReactNode } from 'react';
import { MicrophoneTake, SampleEditor, PeakMeter } from './Sampler';
import { DrumTranscription } from './DrumTranscription';
import { TimedDrumEditor } from './TimedDrumEditor';
import { StudioConductor, songPositionText } from './StudioConductor';
import { arrangementEndBeat, studioBarCount } from './conductor';
import { ChannelStrip } from './ChannelStrip';
import './studio.css';

export type StudioSection = 'session' | 'arrange' | 'mixer';
interface Props {
  grooves?: Groove[];
  nativeRack?: ReactNode;
  userPresets?: Patch[];
  arrangementAudio?: ArrangementAudioProps;
  midi?: MidiManager;
  importSong?: ReactNode;
  importNotes?: string[];
  studio: StudioState;
  onChange: (state: StudioState, edit?: 'keep-song-length') => void;
  onLoadDemo?: (state: StudioState, bpm: number) => void;
  playback: StudioPlayback;
  patch: Patch;
  phrase: Phrase;
  startAudio: () => Promise<void>;
  notify: (message: string) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onEditPhrase?: (
    patch: Patch,
    phrase: Phrase,
    trackId: string,
    sceneId: string,
  ) => void;
  section?: StudioSection;
  onSectionChange?: (view: StudioSection) => void;
  onAction?: (name: string) => void;
}
const icons = { synth: Music2, drums: Drum, sample: AudioLines };
const titles = { synth: 'Synth', drums: 'Drums', sample: 'Sample' };
const sections = { session: 'Session', arrange: 'Arrange', mixer: 'Mixer' };
const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String(e);
const selectedStyle = (selected: boolean) =>
  selected ? 'is-selected' : undefined;
const phraseCounts = new WeakMap<Phrase, number>();
function noteCount(p: Phrase) {
  const known = phraseCounts.get(p);
  if (known !== undefined) return known;
  let count = 0;
  for (const layer of p.layers)
    for (const event of layer.events)
      if (event.event.type === 'noteOn') count++;
  phraseCounts.set(p, count);
  return count;
}
const clipSummary = (c: StudioClip | undefined) =>
  !c
    ? 'Empty'
    : c.kind === 'drums'
      ? (c.hits ? c.hits.length : c.steps.flat().filter(Boolean).length) + ' hits'
      : c.kind === 'synth'
        ? noteCount(c.phrase) + ' notes'
        : 'Audio';
function NameField({
  name,
  label,
  commit,
}: {
  name: string;
  label: string;
  commit: (v: string) => void;
}) {
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  return (
    <label>
      {label}
      <input
        aria-label={label}
        maxLength={96}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const v = draft.trim();
          if (v && v !== name) commit(v);
          setDraft(v || name);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </label>
  );
}
export function Studio({
  grooves = [],
  nativeRack,
  userPresets,
  arrangementAudio,
  midi,
  importSong,
  importNotes,
  studio: sourceStudio,
  onChange: commitStudio,
  onLoadDemo,
  playback,
  patch,
  phrase,
  startAudio,
  notify,
  section,
  onSectionChange,
  onAction,
  onEditPhrase,
  onUndo,
  onRedo,
}: Props) {
  const { studio, onChange } = useMixCaptureStudio(sourceStudio, commitStudio, playback, notify);
  // The playback clock publishes sub-beat positions to its subscribers. This
  // panel displays whole bars and clip changes, so don't reconcile the grid
  // or preset browser on every scheduling tick.
  const visibleTransport = useMemo(() => {
    let shown = playback.getSnapshot();
    return () => {
      const next = playback.getSnapshot();
      if (
        shown.mode !== next.mode ||
        shown.sceneId !== next.sceneId ||
        shown.queuedSceneId !== next.queuedSceneId ||
        shown.queuedSlot !== next.queuedSlot ||
        shown.bar !== next.bar ||
        shown.arrangementIndex !== next.arrangementIndex ||
        shown.error !== next.error ||
        shown.activeClips !== next.activeClips
      )
        shown = next;
      return shown;
    };
  }, [playback]);
  const transport = useSyncExternalStore(playback.subscribe, visibleTransport);
  const captureMode = useSyncExternalStore(
    playback.sceneCapture.subscribe,
    () => playback.sceneCapture.getSnapshot().mode,
  );
  const [internal, setInternal] = useState<StudioSection>('session'),
    view = section ?? internal;
  const [trackId, setTrackId] = useState(''),
    [sceneId, setSceneId] = useState(''),
    [addKind, setAddKind] = useState<TrackKind>('synth');
  const [pendingAction, setPendingAction] = useState<'arrange' | 'scene' | 'clip' | 'import'>();
  const busy = pendingAction !== undefined;
  const [demoName, setDemoName] = useState('Circuit Bloom');
  const [loadingDemo, setLoadingDemo] = useState(false);
  const pendingDemo = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null),
    current = useRef(studio);
  current.current = studio;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pendingDemo.current?.abort();
    };
  }, []);
  const track = studio.tracks.find((t) => t.id === trackId) ?? studio.tracks[0],
    scene = studio.scenes.find((s) => s.id === sceneId) ?? studio.scenes[0];
  const trackPages = useTrackPages(studio.tracks, track?.id, 'Studio');
  const clip = track?.clips[scene.id];
  const sceneIndex = studio.scenes.indexOf(scene);
  const [drumBeat, setDrumBeat] = useState(0);
  const swapView = (next: StudioSection) => {
    setInternal(next);
    onSectionChange?.(next);
  };
  const changeTrack = (id: string, edits: Partial<StudioTrack>) =>
    onChange(pruneDeviceAutomation({
      ...studio,
      tracks: studio.tracks.map((t) => (t.id === id ? { ...t, ...edits } : t)),
    }));
  function changeClip(next: StudioClip | null) {
    if (!track) return;
    // Editing a clip's notes or sample keeps its performance preferences.
    // An explicit launch: undefined from Reset removes them deliberately.
    const prior = track.clips[scene.id];
    if (next && prior?.launch && !Object.hasOwn(next, 'launch'))
      next = { ...next, launch: prior.launch };
    if (next && next.kind !== 'sample' && prior?.groove && !Object.hasOwn(next, 'groove'))
      next = { ...next, groove: prior.groove };
    const clips = { ...track.clips };
    if (next) clips[scene.id] = next;
    else delete clips[scene.id];
    onChange(
      removeUnusedAssets({
        ...studio,
        tracks: studio.tracks.map((t) =>
          t.id === track.id ? { ...t, clips } : t,
        ),
      }),
    );
  }
  async function reset(demo: boolean) {
    if (pendingDemo.current) return;
    if (
      (studio.tracks.length ||
        studio.arrangement.length ||
        studio.conductor ||
        studio.scenes.length > 1) &&
      !window.confirm(
        demo
          ? 'Replace the Studio tracks, scenes and arrangement with the demo?'
          : 'Clear the Studio tracks, scenes and arrangement?',
      )
    )
      return;
    const selectedDemo = nativeDemos.find((item) => item.title === demoName) ?? nativeDemos[0];
    const request = new AbortController();
    pendingDemo.current = request;
    setLoadingDemo(demo);
    try {
      const next = demo ? await selectedDemo.build(request.signal) : emptyStudio();
      if (request.signal.aborted) return;
      if (current.current !== studio) {
        notify('Studio changed while the demo was opening. Choose Load demo again.');
        return;
      }
      playback.stop();
      if (demo && onLoadDemo) onLoadDemo(next, selectedDemo.bpm);
      else onChange(next);
      setSceneId(next.scenes[0].id);
      setTrackId(next.tracks[0]?.id ?? '');
      swapView('session');
      if (demo) {
        reportLearnAction('studio-demo');
        onAction?.('studio-demo');
      }
      notify(demo ? 'Loaded ' + selectedDemo.title + '. ' + selectedDemo.loadHint : 'Blank Studio ready.');
    } catch (error) {
      if (!request.signal.aborted)
        notify('Demo unavailable. ' + (error instanceof Error ? error.message : 'Try again.'));
    } finally {
      pendingDemo.current = null;
      if (mounted.current) setLoadingDemo(false);
    }
  }
  function addTrack() {
    if (studio.tracks.length >= TRACK_LIMIT) return;
    const next = newTrack(
      addKind,
      titles[addKind] +
        ' ' +
        (studio.tracks.filter((t) => t.kind === addKind).length + 1),
      patch,
    );
    if (addKind === 'drums')
      next.clips[scene.id] = { kind: 'drums', steps: emptySteps() };
    onChange({ ...studio, tracks: [...studio.tracks, next] });
    setTrackId(next.id);
    onAction?.('studio-track');
  }
  function addScene() {
    if (studio.scenes.length >= SCENE_LIMIT) return;
    const next = {
      id: newId(),
      name: 'Scene ' + (studio.scenes.length + 1),
      bars: 2 as Bars,
    };
    onChange({ ...studio, scenes: [...studio.scenes, next] });
    setSceneId(next.id);
  }
  async function play(
    kind: 'scene' | 'clip' | 'arrange',
    target: string,
    trackKey = '',
    startStep = 0,
    signal?: AbortSignal,
  ) {
    if (busy) return;
    setPendingAction(kind);
    try {
      await startAudio();
      if (signal?.aborted) return;
      if (kind === 'arrange') await playback.playArrangement(startStep);
      else if (kind === 'clip') await playback.launchClip(trackKey, target, signal);
      else {
        await playback.launchScene(target);
        reportLearnAction('scene-launched');
        onAction?.('studio-scene');
      }
      onAction?.('studio-play');
    } catch (e) {
      if (!signal?.aborted) notify(errorMessage(e));
    } finally {
      setPendingAction(undefined);
    }
  }
  function capture() {
    if (
      !track ||
      track.kind !== 'synth' ||
      !phrase.layers.some((l) => l.events.length)
    )
      return;
    if (
      Object.keys(track.clips).length &&
      !window.confirm(
        'Use the current instrument sound for this track and copy the phrase into the selected scene?',
      )
    )
      return;
    try {
      const next = {
        ...track,
        patch: clonePatch(patch),
        clips: {
          ...track.clips,
          [scene.id]: {
            kind: 'synth' as const,
            phrase: structuredClone(phrase),
            ...(clip?.launch ? { launch: clip.launch } : {}),
          },
        },
      };
      onChange(
        parseStudio({
          ...studio,
          tracks: studio.tracks.map((t) => (t.id === track.id ? next : t)),
        }),
      );
      notify('Copied the instrument sound and phrase to ' + track.name + '.');
      reportLearnAction('studio-clip-copied');
      onAction?.('studio-capture');
    } catch (e) {
      notify(errorMessage(e));
    }
  }
  async function importSample(file: File) {
    if (!track || track.kind !== 'sample') return;
    const id = track.id,
      slot = scene.id,
      previousClip = track.clips[slot];
    setPendingAction('import');
    try {
      const asset = await playback.importSample(file);
      if (!mounted.current) return;
      const latest = current.current,
        target = latest.tracks.find((t) => t.id === id);
      if (
        !target ||
        target.kind !== 'sample' ||
        target.clips[slot] !== previousClip ||
        !latest.scenes.some((s) => s.id === slot)
      )
        throw Error(
          'The sample destination changed. Choose a slot and import again.',
        );
      const clips = {
        ...target.clips,
        [slot]: { kind: 'sample' as const, assetId: asset.id,
          ...(previousClip?.launch ? { launch: previousClip.launch } : {}) },
      };
      const next = removeUnusedAssets({
        ...latest,
        assets: latest.assets.some(a => a.id === asset.id) ? latest.assets : [...latest.assets, asset],
        tracks: latest.tracks.map((t) => (t.id === id ? { ...t, clips } : t)),
      });
      if (
        next.assets.length > ASSET_LIMIT ||
        next.assets.reduce((n, a) => n + a.data.length, 0) > ASSET_POOL_CHARS
      )
        throw Error(
          'Sample pool is full. Clear an unused sample clip before importing.',
        );
      onChange(parseStudio(next));
      notify('Sample ready: ' + asset.name);
      reportLearnAction('sample-loaded');
      onAction?.('studio-sample');
    } catch (e) {
      notify(errorMessage(e));
    } finally {
      setPendingAction(undefined);
    }
  }
  function append() {
    if (studio.arrangement.length >= ARRANGEMENT_LIMIT) return;
    try {
      onChange(appendSongScene(studio, scene));
    } catch (error) {
      notify(errorMessage(error));
      return;
    }
    reportLearnAction('clip-arranged');
    onAction?.('studio-arrange');
  }
  const arrangementTiming = useMemo(() => {
    const end = arrangementEndBeat(studio);
    let cursor = 0;
    const sections = studio.arrangement.map((item) => {
      const start = Math.min(cursor, end);
      cursor +=
        stepBeats(item, studio.scenes.find((s) => s.id === item.sceneId)?.bars ?? 0) * item.repeats;
      return { start, end: Math.min(cursor, end) };
    });
    return { bars: studioBarCount(studio, end), sections };
  }, [studio]);
  const hasSong = arrangementEndBeat(studio) > 0 || linkedTimelineSeconds(arrangementAudio?.timeline) > 0;
  const liveScene = studio.scenes.find((s) => s.id === transport.sceneId);
  const queued = studio.scenes.find((s) => s.id === transport.queuedSceneId);
  const queuedTrack = studio.tracks.find(t => t.id === transport.queuedSlot?.trackId);
  function editMixer(t: StudioTrack, edits: Partial<StudioTrack>) {
    changeTrack(t.id, edits);
    if ('devices' in edits) reportLearnAction('devices-edited');
    else reportLearnAction('mix-changed');
    onAction?.('studio-mix');
  }
  return (
    <section className="studio-work" aria-label="Multitrack studio">
      <header className="studio-head">
        <div>
          <span className="studio-kicker">
            <Layers3 size={14} /> MULTITRACK
          </span>
          <h2>Studio</h2>
        </div>
        <div className="studio-actions">
          {importSong}
          <button
            aria-label="Undo Studio edit"
            onClick={onUndo}
            disabled={!onUndo}
          >
            Undo
          </button>
          <button
            aria-label="Redo Studio edit"
            onClick={onRedo}
            disabled={!onRedo}
          >
            Redo
          </button>
          <label className="studio-demo-picker">
            Demo
            <select aria-label="Demo session" disabled={loadingDemo} value={demoName} onChange={(e) => setDemoName(e.target.value)}>
              {nativeDemos.map((item) => <option key={item.id}>{item.title}</option>)}
            </select>
          </label>
          <button disabled={loadingDemo} onClick={() => void reset(true)}>{loadingDemo ? 'Opening demo…' : 'Load demo'}</button>
          <button disabled={loadingDemo} onClick={() => void reset(false)}>Blank studio</button>
        </div>
      </header>
      <div className="studio-nav">
        <div className="studio-tabs" aria-label="Studio views">
          {(Object.entries(sections) as [StudioSection, string][]).map(
            ([v, name], i) => {
              const Icon = [Layers3, ListMusic, SlidersHorizontal][i];
              return (
                <button
                  key={v}
                  className={selectedStyle(view === v)}
                  aria-pressed={view === v}
                  onClick={() => swapView(v)}
                >
                  <Icon size={15} />
                  {name}
                </button>
              );
            },
          )}
        </div>
        <div className="studio-transport">
          <span className="studio-mode" aria-live="polite">
            {pendingAction === 'arrange' && transport.mode === 'stopped'
              ? 'Preparing arrangement…'
              : transport.mode === 'stopped'
                ? 'Stopped'
                : transport.mode === 'scene'
                  ? 'Session live'
                  : 'Arrangement live'}
          </span>
          {liveScene && transport.mode !== 'stopped' && (
            <span>
              {liveScene.name} · Bar {transport.bar}
            </span>
          )}
          {queuedTrack && transport.queuedSlot
            ? <span>Queued · {transport.queuedSlot.kind==='stop'?'Stop '+queuedTrack.name:queuedTrack.name+' in '+queued?.name}</span>
            : queued && <span>Queued · {queued.name}</span>}
          <button
            onClick={() => playback.stop()}
            disabled={transport.mode === 'stopped'}
            aria-label="Stop studio"
          >
            <Square size={12} />
            Stop
          </button>
        </div>
      </div>
      {view !== 'arrange' && trackPages.controls}
      <TrackOrganizer
        tracks={studio.tracks}
        apply={(tracks) => onChange({ ...studio, tracks })}
        locked={captureMode !== 'idle' ? 'Finish or discard the scene take before moving tracks.' : undefined}
      />
      <SceneCapturePanel studio={sourceStudio} player={playback} bpm={phrase.bpm} commit={commitStudio} />
      <MixCapturePanel studio={sourceStudio} player={playback} commit={commitStudio} />
      {!!importNotes?.length && (
        <details className="studio-import-notes">
          <summary>MIDI import notes ({importNotes.length})</summary>
          <ul>{importNotes.map(note => <li key={note}>{note}</li>)}</ul>
        </details>
      )}
      {transport.error && (
        <p role="alert" className="studio-alert">
          {transport.error}
        </p>
      )}
      {view === 'session' && (
        <>
          <div className="studio-toolbar">
            <div>
              <h3>Clip launcher</h3>
              <p>
                Select a slot to edit its notes and launch behavior. Each clip
                has its own launch grid; whole scenes start on the next bar.
              </p>
            </div>
            <div className="studio-actions">
              <select
                aria-label="New track type"
                value={addKind}
                onChange={(e) => setAddKind(e.target.value as TrackKind)}
              >
                {Object.entries(titles).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <button
                onClick={addTrack}
                disabled={studio.tracks.length >= TRACK_LIMIT}
              >
                <Plus size={15} />
                Add track
              </button>
              <button
                onClick={addScene}
                disabled={studio.scenes.length >= SCENE_LIMIT}
              >
                <Plus size={15} />
                Add scene
              </button>
            </div>
          </div>
          <div className="studio-scene-page">
            <button
              aria-label="Previous session scene"
              disabled={sceneIndex === 0}
              onClick={() => setSceneId(studio.scenes[sceneIndex - 1].id)}
            >
              ‹
            </button>
            <label>
              Session scene
              <select
                aria-label="Session scene"
                value={scene.id}
                onChange={(e) => setSceneId(e.target.value)}
              >
                {studio.scenes.map((s, i) => (
                  <option key={s.id} value={s.id}>
                    {i + 1} / {studio.scenes.length} · {s.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              aria-label="Next session scene"
              disabled={sceneIndex === studio.scenes.length - 1}
              onClick={() => setSceneId(studio.scenes[sceneIndex + 1].id)}
            >
              ›
            </button>
          </div>
          <DrumTranscription key={scene.id + '/' + scene.bars + '/' + phrase.bpm}
            bpm={phrase.bpm} beats={scene.bars * 4} scene={scene.name} full={studio.tracks.length >= TRACK_LIMIT}
            player={playback} commit={(clip, name) => {
              if (studio.tracks.length >= TRACK_LIMIT) return;
              const next = newTrack('drums', name.slice(0, 96), patch);
              next.clips[scene.id] = clip;
              onChange({ ...studio, tracks: [...studio.tracks, next] });
              setTrackId(next.id);
              notify('Added ' + next.name + ' to ' + scene.name + '.');
            }} />
          <div className="studio-grid-scroll">
            <table className="studio-grid">
              <thead>
                <tr>
                  <th scope="col">Tracks / Scenes</th>
                  {studio.scenes.map((s) => {
                    const populated = studio.tracks.some((t) => {
                      const c = t.clips[s.id];
                      return (
                        c &&
                        (c.kind === 'sample' ||
                          (c.kind === 'drums'
                            ? c.hits
                              ? c.hits.length > 0
                              : c.steps.some((r) => r.some(Boolean))
                            : c.phrase.layers.some((l) => l.events.length)))
                      );
                    });
                    return (
                      <th scope="col" key={s.id} data-current={scene.id === s.id}>
                        <div className="studio-slot">
                          <button
                            className={selectedStyle(scene.id === s.id)}
                            onClick={() => setSceneId(s.id)}
                          >
                            {s.name}
                            <small>{s.bars} bars</small>
                          </button>
                          <button
                            aria-label={'Launch ' + s.name}
                            title={populated ? 'Launch scene' : 'Launch an empty scene to stop all clips'}
                            disabled={!studio.tracks.length || busy}
                            onClick={() => void play('scene', s.id)}
                          >
                            <Play size={14} />
                          </button>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {trackPages.visible.map((t) => {
                  const Icon = icons[t.kind];
                  return (
                    <tr key={t.id} data-kind={t.kind}>
                      <th scope="row">
                        <button
                          aria-pressed={t.id === track?.id}
                          onClick={() => setTrackId(t.id)}
                        >
                          <Icon size={15} />
                          {t.name}
                        </button>
                        <button
                          aria-label={'Stop '+t.name+' on next bar'}
                          title="Stop this track on the next bar; other clips keep playing"
                          disabled={busy || transport.mode !== 'scene' || (!transport.activeClips[t.id] && queuedTrack?.id !== t.id)}
                          onClick={() => {
                            try { playback.stopClip(t.id); }
                            catch (error) { notify(errorMessage(error)); }
                          }}
                        >
                          <Square size={12} /> Stop clip
                        </button>
                      </th>
                      {studio.scenes.map((s) => {
                        const c = t.clips[s.id],
                          active =
                            transport.activeClips[t.id] === s.id &&
                            transport.mode !== 'stopped';
                        return (
                          <td key={s.id} data-current={scene.id === s.id}>
                            <div
                              className={
                                'studio-slot ' + (active ? 'is-playing' : '')
                              }
                            >
                              <button
                                className={selectedStyle(
                                  track?.id === t.id && scene.id === s.id,
                                )}
                                aria-label={'Edit ' + t.name + ' in ' + s.name}
                                onClick={() => {
                                  setTrackId(t.id);
                                  setSceneId(s.id);
                                }}
                              >
                                {active && <span className="studio-pulse" />}
                                {clipSummary(c)}
                              </button>
                              <ClipLaunchButton
                                gate={c?.launch?.mode === 'gate'}
                                repeat={c?.launch?.mode === 'repeat'}
                                label={
                                  'Launch ' + t.name + ' in ' + s.name
                                }
                                disabled={!c || busy}
                                launch={(signal) => play('clip', s.id, t.id, 0, signal)}
                                release={() => playback.releaseClip(t.id, s.id)}
                              >
                                <Play size={12} />
                              </ClipLaunchButton>
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <StudioClipBatchEditor studio={studio}
            locked={transport.mode !== 'stopped' || captureMode !== 'idle' || busy || loadingDemo || !!arrangementAudio?.songTimeLock}
            commit={(next) => onChange(next, 'keep-song-length')} />
          {!studio.tracks.length && (
            <p className="studio-empty">
              Add a synth, drum or sample track to build a scene, or load the
              three-track demo.
            </p>
          )}
          <div className="studio-details">
            <section className="studio-scene">
              <h3>Scene settings</h3>
              <SceneFollowPanel key={scene.id} name={scene.name} value={scene.follow}
                targets={studio.scenes} disabled={captureMode !== 'idle'}
                change={follow => onChange({ ...studio, scenes: studio.scenes.map(s => s.id === scene.id ? { ...s, follow } : s) })}/>
              <div className="studio-field-row">
                <NameField
                  key={scene.id}
                  label="Scene name"
                  name={scene.name}
                  commit={(name) =>
                    onChange({
                      ...studio,
                      scenes: studio.scenes.map((s) =>
                        s.id === scene.id ? { ...s, name } : s,
                      ),
                    })
                  }
                />
                <label>
                  Length
                  <select
                    aria-label="Scene length"
                    value={scene.bars}
                    onChange={(e) =>
                      onChange({
                        ...studio,
                        scenes: studio.scenes.map((s) =>
                          s.id === scene.id
                            ? { ...s, bars: Number(e.target.value) as Bars }
                            : s,
                        ),
                      })
                    }
                  >
                    {[1, 2, 4, 8].map((b) => (
                      <option key={b} value={b}>
                        {b} bars
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="studio-actions">
                <button
                  disabled={studio.arrangement.length >= ARRANGEMENT_LIMIT}
                  onClick={append}
                >
                  Add to arrangement
                </button>
                <button
                  disabled={studio.scenes.length === 1}
                  title="Delete selected scene"
                  aria-label="Delete selected scene"
                  onClick={() => {
                    if (
                      window.confirm(
                        'Delete this scene, its clips and its arrangement entries?',
                      )
                    ) {
                      playback.stop();
                      onChange(removeScene(studio, scene.id));
                    }
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </section>
            {track && (
              <section className="studio-clip">
                <h3>
                  {track.name}
                  <ChevronRight size={13} />
                  {scene.name}
                </h3>
                <div className="studio-field-row">
                  <NameField
                    key={track.id}
                    label="Track name"
                    name={track.name}
                    commit={(name) => changeTrack(track.id, { name })}
                  />
                  {track.kind === 'synth' && (
                    <><FactorySoundSelect
                      key={track.id}
                      label="Track sound"
                      value={track.patch}
                      userPresets={userPresets}
                      onChange={(chosen) => changeTrack(track.id, { patch: clonePatch(chosen) })}
                    />
                    <button type="button" onClick={() => {
                      changeTrack(track.id, { patch: clonePatch(patch) });
                      notify('Applied the performance sound to ' + track.name + '.');
                    }}>Use current performance sound</button></>
                  )}
                </div>
                {clip && <ClipLaunchPanel
                  key={track.id + '/' + scene.id}
                  name={track.name + ' · ' + scene.name}
                  value={clip.launch}
                  targets={studio.scenes.filter(s => !!track.clips[s.id])}
                  disabled={captureMode !== 'idle'}
                  change={(launch) => {
                    changeClip({ ...clip, launch });
                    reportLearnAction('clip-launch-edited');
                  }}
                />}
                {clip && clip.kind !== 'sample' && <StudioGroovePanel
                  key={'groove/' + track.id + '/' + scene.id}
                  studio={studio} pool={studio.grooves ?? grooves} trackId={track.id} sceneId={scene.id}
                  disabled={busy || captureMode !== 'idle' || playback.mixCapture.active} change={onChange}
                  notify={notify}
                />}
                {track.kind === 'synth' && (
                  <>
                    {midi && <TrackMidiPanel track={track} midi={midi} change={midiOut=>changeTrack(track.id,{midiOut})}/>}
                    <button
                      disabled={!phrase.layers.some((l) => l.events.length)}
                      onClick={capture}
                    >
                      Copy instrument phrase + sound
                    </button>
                    {clip?.kind === 'synth' && onEditPhrase && (
                      <button
                        onClick={() =>
                          onEditPhrase(
                            clonePatch(track.patch),
                            structuredClone(clip.phrase),
                            track.id,
                            scene.id,
                          )
                        }
                      >
                        Edit in piano roll
                      </button>
                    )}
                    <p>
                      {phrase.layers.some((l) => l.events.length)
                        ? 'Copies the current phrase into this slot. Its sound applies to the whole track.'
                        : 'Record or compose an instrument phrase to copy it here.'}
                    </p>
                  </>
                )}
                {track.kind === 'drums' && <DrumRackPanel key={track.id} studio={studio} track={track} scene={scene.id}
                  player={playback} midi={midi} playing={transport.mode !== 'stopped'} change={onChange} />}
                {clip?.kind === 'drums' && clip.hits && (
                  <TimedDrumEditor
                    key={track.id + '/' + scene.id}
                    clip={clip}
                    onChange={changeClip}
                  />
                )}
                {track.kind === 'drums' && !(clip?.kind === 'drums' && clip.hits) && (
                  <div
                    className="studio-steps"
                    aria-label="16-step drum sequencer"
                  >
                    <div className="studio-beat-pages" role="group" aria-label="Drum beat to edit">
                      {[0, 1, 2, 3].map((beat) => (
                        <button
                          key={beat}
                          aria-label={'Edit drum beat ' + (beat + 1)}
                          aria-pressed={drumBeat === beat}
                          onClick={() => setDrumBeat(beat)}
                        >
                          Beat {beat + 1}
                        </button>
                      ))}
                    </div>
                    {DRUM_ROWS.map((row, r) => (
                      <div className="studio-step-row" key={row}>
                        <span>{row}</span>
                        {Array.from({ length: 16 }, (_, step) => {
                          const steps =
                            clip?.kind === 'drums' && clip.steps ? clip.steps : emptySteps();
                          return (
                            <button
                              key={step}
                              data-current={Math.floor(step / 4) === drumBeat}
                              className={
                                (step % 4 === 0 ? 'beat-start ' : '') +
                                (steps[r][step] ? 'step-on' : '')
                              }
                              aria-label={row + ' step ' + (step + 1)}
                              aria-pressed={steps[r][step]}
                              onClick={() => {
                                const next = steps.map((lane, l) =>
                                  l === r
                                    ? lane.map((v, k) => (k === step ? !v : v))
                                    : lane,
                                );
                                changeClip({ kind: 'drums', steps: next });
                                if (next[r][step]) reportLearnAction('studio-drum-written');
                                onAction?.('studio-drums');
                              }}
                            >
                              {step + 1}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
                {track.kind === 'sample' && (
                  <div className="studio-sample">
                    <input
                      ref={fileInput}
                      hidden
                      type="file"
                      accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a"
                      onChange={(e) => {
                        const file = e.currentTarget.files?.[0];
                        e.currentTarget.value = '';
                        if (file) void importSample(file);
                      }}
                    />
                    <button
                      disabled={busy}
                      onClick={() => fileInput.current?.click()}
                    >
                      Import audio sample
                    </button>
                    <p>
                      {clip?.kind === 'sample'
                        ? studio.assets.find((a) => a.id === clip.assetId)?.name
                        : 'Choose a mono or stereo sample up to 15 seconds and 2 MiB. The project includes the audio.'}
                    </p>
                    <MicrophoneTake
                      key={track.id + ' ' + scene.id}
                      importFile={importSample}
                      disabled={busy}
                      notify={notify}
                    />
                    {clip?.kind === 'sample' && (
                      <SampleEditor
                        key={[track.id, scene.id, clip.assetId].join('/')}
                        trackId={track.id}
                        midi={midi}
                        clip={clip}
                        asset={
                          studio.assets.find((a) => a.id === clip.assetId)!
                        }
                        playback={playback}
                        change={changeClip}
                      />
                    )}
                    {studio.assets.length > 0 && (
                      <label>
                        Sample pool
                        <select
                          value={clip?.kind === 'sample' ? clip.assetId : ''}
                          onChange={(e) => {
                            if (e.target.value) {
                              changeClip({
                                kind: 'sample',
                                assetId: e.target.value,
                              });
                              reportLearnAction('sample-loaded');
                            }
                          }}
                        >
                          <option value="">Select sample</option>
                          {studio.assets.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                )}
                <div className="studio-actions studio-maintenance">
                  <button
                    disabled={!clip}
                    onClick={() => {
                      if (window.confirm('Clear this clip?')) changeClip(null);
                    }}
                  >
                    Clear clip
                  </button>
                  <button
                    onClick={() => {
                      if (
                        window.confirm('Delete this track and all its clips?')
                      ) {
                        playback.stop();
                        onChange(
                          removeUnusedAssets({
                            ...studio,
                            ...(studio.automation ? {automation:studio.automation.filter(l=>l.trackId!==track.id)} : {}),
                            tracks: studio.tracks.filter(
                              (t) => t.id !== track.id,
                            ),
                          }),
                        );
                      }
                    }}
                  >
                    Delete track
                  </button>
                </div>
              </section>
            )}
          </div>
        </>
      )}
      {view === 'arrange' && (
        <>
          <div className="studio-toolbar">
            <div>
              <h3>Arrangement</h3>
              <p>
                {arrangementTiming.bars} {arrangementTiming.bars === 1 ? 'bar' : 'bars'} · {studio.arrangement.length} {studio.arrangement.length === 1 ? 'section' : 'sections'}
              </p>
            </div>
            <div className="studio-actions">
              <select
                aria-label="Scene to arrange"
                value={scene.id}
                onChange={(e) => setSceneId(e.target.value)}
              >
                {studio.scenes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <button
                onClick={append}
                disabled={studio.arrangement.length >= ARRANGEMENT_LIMIT}
              >
                <Plus size={14} />
                Add to arrangement
              </button>
              <button
                className="studio-launch"
                disabled={!hasSong || busy}
                onClick={() => void play('arrange', '')}
              >
                <Play size={14} />
                Play arrangement
              </button>
            </div>
          </div>
          {!hasSong && (
            <p className="studio-empty">
              Choose a scene and add it to the arrangement. Sections play from
              top to bottom.
            </p>
          )}
          {arrangementAudio && <LinearArrangement {...arrangementAudio} studio={studio} phrase={phrase}
            patch={patch} player={playback} onChange={onChange} startAudio={startAudio}
            onEditSource={(track,scene)=>{setTrackId(track);setSceneId(scene);swapView('session');}}/>}
          <MixAutomationEditor studio={studio} player={playback} playing={transport.mode!=='stopped'} onChange={onChange}/>
          <div className="studio-arrange-body">
          <StudioConductor
            studio={studio}
            projectBpm={phrase.bpm}
            playing={transport.mode !== 'stopped'}
            stop={() => playback.stop()}
            onChange={onChange}
          />
          <ol className="studio-arrangement">
            {studio.arrangement.map((a, index) => {
              const s = studio.scenes.find((x) => x.id === a.sceneId)!;
              return (
                <li
                  key={a.id}
                  className={
                    transport.mode === 'arrangement' &&
                    transport.arrangementIndex === index
                      ? 'live-step'
                      : ''
                  }
                >
                  <span className="studio-index">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <strong>{s.name}</strong>
                  <small>{songPositionText(studio, arrangementTiming.sections[index].start)} → {songPositionText(studio, arrangementTiming.sections[index].end)}</small>
                    {a.launch || a.beats !== undefined ? (
                      <label>
                        Pass length · beats
                        <input
                          aria-label={'Pass length for section ' + (index + 1)}
                          key={a.beats}
                          type="number"
                          min={0.000001}
                          max={s.bars * 4}
                          step="any"
                          defaultValue={stepBeats(a, s.bars)}
                          onBlur={(e) => {
                            const value = e.currentTarget.valueAsNumber;
                            if (!e.currentTarget.value || !e.currentTarget.checkValidity()) {
                              e.currentTarget.value = String(stepBeats(a, s.bars));
                              notify('Enter a positive pass length within the scene.');
                              return;
                            }
                            if (value !== stepBeats(a, s.bars))
                              onChange({
                                ...studio,
                                arrangement: studio.arrangement.map((item) =>
                                  item.id === a.id ? { ...item, beats: value } : item,
                                ),
                              });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') e.currentTarget.blur();
                          }}
                        />
                      </label>
                    ) : null}
                  <label>
                    Repeats
                    <select
                      aria-label={'Repeats for section ' + (index + 1)}
                      value={a.repeats}
                      onChange={(e) => {
                        onChange({
                          ...studio,
                          arrangement: studio.arrangement.map((item) =>
                            item.id === a.id
                              ? { ...item, repeats: Number(e.target.value) }
                              : item,
                          ),
                        });
                        reportLearnAction('clip-arranged');
                      }}
                    >
                      {Array.from({ length: 16 }, (_, i) => (
                        <option key={i}>{i + 1}</option>
                      ))}
                    </select>
                  </label>
                  <div className="studio-actions">
                    <button type="button" disabled={busy}
                      aria-label={'Play from section ' + (index + 1)}
                      title="Play the arrangement from this section"
                      onClick={() => void play('arrange', '', '', index)}>
                      <Play size={13} /> Play from here
                    </button>
                    {([-1, 1] as const).map((d) => (
                      <button
                        key={d}
                        disabled={
                          d === -1
                            ? index === 0
                            : index === studio.arrangement.length - 1
                        }
                        aria-label={
                          'Move section ' +
                          (index + 1) +
                          (d === -1 ? ' up' : ' down')
                        }
                        onClick={() => {
                          onChange(moveStep(studio, index, d));
                          reportLearnAction('clip-arranged');
                        }}
                      >
                        {d === -1 ? (
                          <ArrowUp size={14} />
                        ) : (
                          <ArrowDown size={14} />
                        )}
                      </button>
                    ))}
                    <button
                      aria-label={'Remove section ' + (index + 1)}
                      onClick={() => {
                        onChange({
                          ...studio,
                          arrangement: studio.arrangement.filter(
                            (x) => x.id !== a.id,
                          ),
                        });
                        reportLearnAction('clip-arranged');
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
          </div>
        </>
      )}
      {view === 'mixer' && (
        <>
          <div className="studio-toolbar">
            <div>
              <h3>Track mixer</h3>
              <p>
                Balance the tracks before the stereo output and WAV recorder.
              </p>
            </div>
            <label className="studio-master">
              Studio master{' '}
              <output>{Math.round(studio.masterGain * 100)}%</output>
              <input
                type="range"
                aria-label="Studio master gain"
                min="0"
                max="150"
                value={Math.round(studio.masterGain * 100)}
                onChange={(e) => {
                  onChange({
                    ...studio,
                    masterGain: Number(e.target.value) / 100,
                  });
                  reportLearnAction('mix-changed');
                }}
              />
            </label>
          </div>
          {!studio.tracks.length && (
            <p className="studio-empty">
              Add tracks in Session to use the mixer.
            </p>
          )}
          <RoutingPanel studio={studio} change={onChange} sampleRate={playback.sampleRate} />
          {nativeRack}
          <div className="studio-strips">
            {trackPages.visible.map((t) => {
              const Icon = icons[t.kind];
              return (
                <article className="studio-strip" data-kind={t.kind} key={t.id}>
                  <Icon size={18} />
                  <strong>{t.name}</strong>
                  <small>{titles[t.kind]}</small>
                  <PeakMeter playback={playback} id={t.id} name={t.name} />
                  <label>
                    Level <output>{Math.round(t.gain * 100)}%</output>
                    <input
                      aria-label={t.name + ' level'}
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={Math.round(t.gain * 100)}
                      onChange={(e) =>
                        editMixer(t, { gain: Number(e.target.value) / 100 })
                      }
                    />
                  </label>
                  <label>
                    Pan{' '}
                    <output>
                      {Math.abs(t.pan) < 0.005
                        ? 'Center'
                        : Math.round(Math.abs(t.pan) * 100) +
                          (t.pan < 0 ? ' L' : ' R')}
                    </output>
                    <input
                      aria-label={t.name + ' pan'}
                      type="range"
                      min="-100"
                      max="100"
                      step="1"
                      value={Math.round(t.pan * 100)}
                      onChange={(e) =>
                        editMixer(t, { pan: Number(e.target.value) / 100 })
                      }
                    />
                  </label>
                  <div className="studio-actions">
                    <button
                      aria-label={'Mute ' + t.name}
                      aria-pressed={t.mute}
                      onClick={() => editMixer(t, { mute: !t.mute })}
                    >
                      Mute
                    </button>
                    <button
                      aria-label={'Solo ' + t.name}
                      aria-pressed={t.solo}
                      onClick={() => editMixer(t, { solo: !t.solo })}
                    >
                      Solo
                    </button>
                  </div>
                  <ChannelStrip name={t.name} sampleRate={playback.sampleRate} value={t.devices}
                    isAutomated={(effectId, key) => !!studio.automation?.some(lane => lane.trackId === t.id &&
                      lane.effectId === effectId && lane.target.split('/')[2] === key)}
                    change={devices=>editMixer(t,{devices})} />
                  <TrackRouting name={t.name} value={t.route} routing={studio.routing} change={route=>editMixer(t,{route})} />
                </article>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
