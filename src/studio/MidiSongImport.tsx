import { studioSessionsDownload } from '../ui/desktopPackage';
import { DemoAudition, DEMO_LISTEN_SECONDS, type DemoListening } from './DemoAudition';
import type { SynthEngine } from '../audio';
import { FactorySoundSelect } from '../design/FactorySoundSelect';
import { useEffect, useRef, useState } from 'react';
import { AudioLines, ChevronDown, FileMusic, Headphones, Music2, Upload } from 'lucide-react';
import type { SongImportPart, SongPartChoice } from '../composer/songImport';
import { MidiSongReader, type SongPreviewDetails } from '../composer/MidiSongReader';
import { FACTORY_PRESETS } from '../model/presets';
import type { Patch } from '../model/types';
import { reportLearnAction } from '../learn/model';
import { LessonPanelHost } from '../learn/panelHost';
import { CollectionControls, CollectionTag, useContentCollections } from '../ui/ContentCollections';
import { collectionMember } from '../model/collections';
import { Dialog } from '../ui/Dialog';
import { TRACK_LIMIT, type StudioState } from './model';
import { studioBarCount, studioBeatToSeconds } from './conductor';
import { demoSongs as examples, demoSongUrl, type DemoSong } from './demoCatalog';
import { nativeDemos, type NativeStudioDemo } from './nativeDemos';
import { MAX_LIVE_FILE } from '../composer/liveImportLimits';
import { MAX_MIDI_FILE } from '../composer/midiImport';
import './midi-song-import.css';

export interface MidiSongImportResult {
  studio: StudioState;
  bpm: number;
  name: string;
  warnings: string[];
}
export interface MidiSongImportProps {
  engine: SynthEngine;
  stopOtherPreviews: () => void;
  currentBpm: number;
  replacingSong: boolean;
  openRequest?: number;
  exampleRequestId?: string;
  onRequestOpened?: () => void;
  onDismiss?: () => boolean;
  onImport: (result: MidiSongImportResult) => void | Promise<void>;
  onAudition?: (patch: Patch) => void | Promise<void>;
  onStopAudition?: () => void;
}
type Row = SongPartChoice & { included: boolean };
type Song = { name: string; preview: SongPreviewDetails };
const gallery = [...nativeDemos.slice().reverse(), ...examples];
const pageSize = 8;
const sounds = new Map(FACTORY_PRESETS.map((p) => [p.id, p]));
const secondsText = (s: number) =>
  Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const labelFor = (p: SongImportPart, liveTrack?: number) =>
  liveTrack ? p.name + ', Live track ' + liveTrack : p.name + ', channel ' + p.channel;
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Please try again.');

export function MidiSongImport(props: MidiSongImportProps) {
  const [open, setOpen] = useState(false);
  const [exampleId, setExampleId] = useState<string>(examples[0].id);
  const example = examples.find((item) => item.id === exampleId) ?? examples[0];
  const exampleUrl = demoSongUrl(example);
  const [browse, setBrowse] = useState(false);
  const [directLibrary, setDirectLibrary] = useState(false);
  const [listening, setListening] = useState<DemoListening | null>(null);
  const [search, setSearch] = useState('');
  const collections = useContentCollections();
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = gallery.filter((demo) => {
    const key = collectionMember('demo', demo.id);
    if (collections.members && !collections.members.has(key)) return false;
    const text = [demo.title, demo.style, demo.focus, demo.description, ...(collections.tags.get(key) ?? [])].join(' ').toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  const [song, setSong] = useState<Song | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [tempo, setTempo] = useState<'source' | 'current'>('source');
  const [editing, setEditing] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [reading, setReading] = useState('');
  const [error, setError] = useState('');
  const [demoPreview] = useState(
    () =>
      new DemoAudition(props.engine, (status, problem) => {
        setListening(status);
        if (problem) setError(problem);
      }),
  );
  const [proposal, setProposal] = useState<MidiSongImportResult | null>(null);
  const [applying, setApplying] = useState(false);
  const [building, setBuilding] = useState(false);
  const reader = useRef<MidiSongReader | null>(null),
    buildInFlight = useRef(false);
  const [hover, setHover] = useState(false);
  const busy = useRef(false),
    generation = useRef(0),
    audition = useRef(0),
    hasAudition = useRef(false),
    lastRequest = useRef<number | undefined>(undefined);
  const cancel = useRef<AbortController | null>(null),
    input = useRef<HTMLInputElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (open && song) previewHeading.current?.focus({ preventScroll: true });
  }, [open, song]);
  const launcher = useRef<HTMLButtonElement>(null),
    focused = useRef<HTMLElement | null>(null);
  const latest = useRef(props);
  latest.current = props;

  function stopPreview() {
    demoPreview.stop();
    audition.current++;
    if (hasAudition.current) {
      hasAudition.current = false;
      latest.current.onStopAudition?.();
    }
  }
  function cleanup() {
    generation.current++;
    reader.current?.close();
    reader.current = null;
    buildInFlight.current = false;
    cancel.current?.abort();
    cancel.current = null;
    stopPreview();
  }
  useEffect(() => () => cleanup(), []);
  function reset() {
    setSong(null);
    setRows([]);
    setTempo('source');
    setEditing(null);
    setPage(0);
    setError('');
    setProposal(null);
    setReading('');
    setBuilding(false);
    setHover(false);
  }
  function launch(requested?: DemoSong, showLibrary = false) {
    if (busy.current) return;
    collections.dismiss();
    collections.setFilter('');
    focused.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cleanup();
    reset();
    setBrowse(showLibrary);
    setDirectLibrary(showLibrary);
    setSearch('');
    setExampleId(requested?.id ?? examples[0].id);
    setOpen(true);
    if (requested) void load(undefined, requested);
  }
  useEffect(() => {
    if (props.openRequest !== lastRequest.current) {
      lastRequest.current = props.openRequest;
      if ((props.openRequest ?? 0) > 0) {
        const requested = examples.find((demo) => demo.id === props.exampleRequestId);
        if (!open || requested || props.exampleRequestId === 'browse')
          launch(requested, props.exampleRequestId === 'browse');
        latest.current.onRequestOpened?.();
      }
    }
  }, [props.openRequest, open]);
  function close() {
    if (busy.current) return;
    cleanup();
    setOpen(false);
    reset();
    if (latest.current.onDismiss?.()) return;
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        const target =
          focused.current?.isConnected && focused.current !== document.body
            ? focused.current
            : launcher.current;
        target?.focus({ preventScroll: true });
      }
    });
  }

  async function load(file?: File, selectedDemo = example) {
    if (busy.current) return;
    cleanup();
    reset();
    const token = generation.current;
    const controller = new AbortController();
    cancel.current = controller;
    const name = file?.name || selectedDemo.title + '.mid';
    const live = /\.als$/i.test(name) ? 'als' : /\.alc$/i.test(name) ? 'alc' : undefined;
    const limit = live ? MAX_LIVE_FILE : MAX_MIDI_FILE;
    const sizeError = live ? 'Choose a Live Set or Clip up to 12 MiB.' : 'Choose a Standard MIDI File up to 4 MiB.';
    setBrowse(false);
    setReading(name);
    try {
      let bytes: ArrayBuffer;
      if (file) {
        if (file.size > limit) throw Error(sizeError);
        bytes = await file.arrayBuffer();
      } else {
        const response = await fetch(demoSongUrl(selectedDemo), { signal: controller.signal });
        if (!response.ok)
          throw Error(
            'The example file could not be opened. Try again or choose a local MIDI file.',
          );
        bytes = await response.arrayBuffer();
      }
      if (token !== generation.current) return;
      if (bytes.byteLength > limit) throw Error(sizeError);
      const currentReader = new MidiSongReader();
      reader.current = currentReader;
      const preview = await currentReader.read(bytes, live);
      if (token !== generation.current) return;
      if (!preview.parts.length) throw Error('This file contains no playable note parts.');
      setSong({ name, preview });
      if (preview.sourceTempoError) setTempo('current');
      setRows(
        preview.parts.map((p, i) => ({
          id: p.id,
          kind: p.kind,
          patchId: sounds.has(p.patchId) ? p.patchId : FACTORY_PRESETS[0].id,
          included: i < TRACK_LIMIT,
        })),
      );
      reportLearnAction('studio-midi-prepared');
    } catch (e) {
      if (token === generation.current) {
        reader.current?.close();
        reader.current = null;
        setError(name + ' · ' + errorText(e));
      }
    } finally {
      if (token === generation.current) {
        setReading('');
        cancel.current = null;
      }
    }
  }
  function change(id: string, edit: Partial<Row>) {
    if (busy.current) return;
    stopPreview();
    setError('');
    setProposal(null);
    setRows((old) => old.map((r) => (r.id === id ? { ...r, ...edit } : r)));
  }
  async function hear(row: Row) {
    const sound = sounds.get(row.patchId);
    if (!sound || !props.onAudition) return;
    stopPreview();
    const token = audition.current;
    hasAudition.current = true;
    setError('');
    try {
      await props.onAudition(sound);
    } catch (e) {
      if (token === audition.current) setError('Sound preview unavailable. ' + errorText(e));
    }
  }
  async function apply(result: MidiSongImportResult, native = !song) {
    if (busy.current) return;
    busy.current = true;
    setApplying(true);
    const token = generation.current;
    try {
      await latest.current.onImport(result);
      reportLearnAction(native ? 'studio-demo' : 'studio-midi-imported');
      if (token === generation.current) {
        busy.current = false;
        setApplying(false);
        close();
      }
    } catch (e) {
      if (token === generation.current) setError(errorText(e));
    } finally {
      busy.current = false;
      if (token === generation.current) setApplying(false);
    }
  }
  async function openSession(demo: NativeStudioDemo) {
    if (busy.current || buildInFlight.current) return;
    cleanup();
    reset();
    const token = generation.current;
    const controller = new AbortController();
    cancel.current = controller;
    buildInFlight.current = true;
    setBuilding(true);
    setReading(demo.title);
    try {
      const studio = await demo.build(controller.signal);
      if (token !== generation.current) return;
      const result = { studio, bpm: demo.bpm, name: demo.title, warnings: [] };
      if (latest.current.replacingSong) setProposal(result);
      else await apply(result, true);
    } catch (e) {
      if (token === generation.current) setError(errorText(e));
    } finally {
      if (token === generation.current) {
        buildInFlight.current = false;
        cancel.current = null;
        setReading('');
        setBuilding(false);
      }
    }
  }
  const selected = rows.filter((r) => r.included),
    count = selected.length;
  const bpm = song && tempo === 'source' ? song.preview.tempo : props.currentBpm;
  async function submit() {
    if (!song || !count || busy.current || buildInFlight.current || !reader.current) return;
    const token = generation.current;
    buildInFlight.current = true;
    setBuilding(true);
    setError('');
    stopPreview();
    try {
      const { studio, warnings } = await reader.current.build(
        selected.map(({ id, kind, patchId }) => ({ id, kind, patchId })),
        bpm,
        tempo === 'source' ? 'source' : 'project',
      );
      if (token !== generation.current) return;
      const result = {
        studio,
        bpm,
        name: song.name.replace(/\.(?:midi?|als|alc)$/i, ''),
        warnings: [...new Set([...song.preview.warnings, ...warnings])],
      };
      if (latest.current.replacingSong) setProposal(result);
      else await apply(result);
    } catch (e) {
      if (token === generation.current) setError(errorText(e));
    } finally {
      if (token === generation.current) {
        buildInFlight.current = false;
        setBuilding(false);
      }
    }
  }
  const preview = song?.preview;
  const conductor = preview?.conductor;
  const endBeat = conductor?.endBeat ?? 0;
  const previewMap = {
    conductor: conductor && tempo === 'current' ? { ...conductor, tempo: [] } : conductor,
  };
  const duration = studioBeatToSeconds(previewMap, endBeat, bpm);
  const barCount = studioBarCount(previewMap, endBeat);
  const openingMeter = conductor?.meter[0] ?? { numerator: 4, denominator: 4 };
  const first = page * pageSize,
    pages = Math.ceil(rows.length / pageSize);
  const direct = directLibrary && browse;
  const activeSong = gallery.find((s) => s.id === listening?.songId);
  const warningList = proposal
    ? [...new Set([...(preview?.warnings ?? []), ...proposal.warnings])]
    : (preview?.warnings ?? []);
  return (
    <>
      <button ref={launcher} type="button" className="midi-song-launcher" onClick={() => launch()}>
        <FileMusic size={16} aria-hidden="true" />
        Import MIDI song
      </button>
      {open && (
        <Dialog title={direct ? 'Demo songs' : 'Import MIDI song'} onClose={close}>
          <LessonPanelHost />
          <fieldset className="midi-song-import" disabled={applying || building}>
            {proposal ? (
              <>
                <h3>Replace the current Studio song?</h3>
                <p>
                  <strong>{song?.name ?? proposal.name}</strong> will replace the Studio tracks, clips and
                  arrangement with {proposal.studio.tracks.length} {proposal.studio.tracks.length === 1 ? 'track' : 'tracks'}.
                  {!song
                    ? ' Its patches, mix and arrangement will open together.'
                    : tempo === 'source'
                    ? ' Arrange will follow the file’s tempo and meter changes.'
                    : ' Arrange will use the fixed project tempo and the file’s meter changes.'}{' '}
                  Session clips and the phrase looper use {proposal.bpm} BPM. You can undo the
                  import.
                </p>
                {warningList.length > 0 && (
                  <details>
                    <summary>Import details ({warningList.length})</summary>
                    <ul>
                      {warningList.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </details>
                )}
                <div className="midi-song-actions">
                  <button
                    type="button"
                    className="midi-song-primary"
                    disabled={applying}
                    onClick={() => void apply(proposal)}
                  >
                    {applying ? 'Importing…' : 'Replace Studio song'}
                  </button>
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => {
                      setProposal(null);
                      setError('');
                    }}
                  >
                    Back to preview
                  </button>
                </div>
              </>
            ) : (
              <>
                <div
                  className={'midi-song-file' + (hover ? ' dragging' : '')}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'copy';
                    setHover(true);
                  }}
                  onDragLeave={(e) => {
                    if (
                      !(e.relatedTarget instanceof Node) ||
                      !e.currentTarget.contains(e.relatedTarget)
                    )
                      setHover(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setHover(false);
                    if (e.dataTransfer.files.length === 1) void load(e.dataTransfer.files[0]);
                    else setError('Drop one MIDI file at a time.');
                  }}
                >
                  {!direct && (
                    <>
                      <div className="midi-song-file-copy">
                        <FileMusic aria-hidden="true" size={22} />
                        <p>
                          {song
                            ? 'Choose another file to replace this preview.'
                            : 'Turn a MIDI file into editable Studio tracks. Choose a file or drop it here.'}
                        </p>
                      </div>
                      <label className="midi-song-tempo">
                        Example song
                        <select
                          aria-label="Example song"
                          value={exampleId}
                          onChange={(e) => {
                            cleanup();
                            reset();
                            setExampleId(e.target.value);
                          }}
                        >
                          {examples.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.title}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="demo-song-summary">
                        <strong>
                          {example.style} · {secondsText(example.seconds)} · {example.trackCount}{' '}
                          tracks
                        </strong>
                        <p>{example.description}</p>
                        <p>{example.focus}</p>
                      </div>
                      <div className="midi-song-actions">
                        <button
                          type="button"
                          aria-expanded={browse}
                          onClick={() => {
                            demoPreview.stop();
                            setBrowse(!browse);
                          }}
                        >
                          Browse demo songs
                        </button>
                        <button
                          type="button"
                          onClick={() => input.current?.click()}
                          disabled={applying}
                        >
                          <Upload size={15} aria-hidden="true" />
                          Choose MIDI or Live file
                        </button>
                        <button type="button" onClick={() => void load()} disabled={applying}>
                          <Music2 size={15} aria-hidden="true" />
                          Try example song
                        </button>
                      </div>
                    </>
                  )}
                  {browse && (
                    <section className="demo-song-browser" aria-label="Demo song library">
                      {!direct && <h4>Demo song library</h4>}
                      <p>
                        Listen to an excerpt of up to {DEMO_LISTEN_SECONDS} seconds. Open a Studio session
                        with its complete mix, or choose individual tracks from a MIDI song.
                      </p>
                      {activeSong && listening && (
                        <div className="demo-listen-status" role="status">
                          <span>
                            {listening.mode === 'loading' ? 'Preparing preview' : 'Playing preview'}{' '}
                            · {activeSong.title} · {secondsText(listening.seconds)}
                          </span>
                          <button
                            type="button"
                            onClick={() => demoPreview.stop()}
                            aria-label="Stop current demo preview"
                          >
                            Stop
                          </button>
                        </div>
                      )}
                      <label>
                        Search demo songs
                        <input
                          type="search"
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          placeholder="Title, style or instrument"
                        />
                      </label>
                      <CollectionControls library={collections} />
                      <small role="status">
                        {matches.length} of {gallery.length} songs
                      </small>
                      <div className="demo-song-list">
                        {matches.map((demo) => (
                          <article key={demo.id}>
                            <div>
                              <h4>{demo.title}</h4>
                              <small>
                                {demo.style} · {secondsText(demo.seconds)} · {demo.trackCount}{' '}
                                tracks
                              </small>
                            </div>
                            <p>{demo.description}</p>
                            <p>{demo.focus}</p>
                            <div className="midi-song-actions">
                              <CollectionTag library={collections} item={{ key: collectionMember('demo', demo.id), name: demo.title }} />
                              <button
                                type="button"
                                className="midi-song-primary"
                                aria-pressed={listening?.songId === demo.id}
                                aria-label={
                                  (listening?.songId === demo.id
                                    ? 'Stop preview of '
                                    : 'Listen to ') + demo.title
                                }
                                onClick={() => {
                                  if (listening?.songId === demo.id) {
                                    demoPreview.stop();
                                    return;
                                  }
                                  stopPreview();
                                  props.stopOtherPreviews();
                                  setError('');
                                  void demoPreview.listen(demo);
                                }}
                              >
                                <Headphones size={14} aria-hidden="true" />
                                {listening?.songId === demo.id ? 'Stop preview' : 'Listen'}
                              </button>
                              {'build' in demo && demo.masteredWav && (
                                <a href={studioSessionsDownload + demo.masteredWav}
                                  target="_blank" rel="noreferrer"
                                  aria-label={'Download ' + demo.title + ' mastered WAV from GitHub'}>
                                  Mastered WAV ↗
                                </a>
                              )}
                              {'build' in demo ? (
                                <button type="button" aria-label={'Open ' + demo.title + ' in Studio'}
                                  onClick={() => void openSession(demo)}>
                                  Open in Studio
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    aria-label={(direct ? 'Open tracks for ' : 'Preview ') + demo.title}
                                    onClick={() => {
                                      setExampleId(demo.id);
                                      void load(undefined, demo);
                                    }}
                                  >
                                    {direct ? 'Open tracks' : 'Preview tracks'}
                                  </button>
                                  <a
                                    href={demoSongUrl(demo)}
                                    download={demo.title + '.mid'}
                                    aria-label={'Download ' + demo.title + ' MIDI'}
                                  >
                                    Download MIDI
                                  </a>
                                </>
                              )}
                            </div>
                          </article>
                        ))}
                      </div>
                    </section>
                  )}
                  <p className="midi-song-note">Choose a Standard MIDI file, a Live 11/12 MIDI arrangement (.als), or a saved MIDI clip (.alc). Live imports use Studio instruments.</p>
                  <input
                    ref={input}
                    hidden
                    type="file"
                    aria-label="MIDI song file"
                    accept=".mid,.midi,.als,.alc,audio/midi,audio/x-midi"
                    onChange={(e) => {
                      const f = e.currentTarget.files?.[0];
                      e.currentTarget.value = '';
                      if (f) void load(f);
                    }}
                  />
                </div>
                {reading && <p role="status">Reading {reading}…</p>}
                {song && preview && (
                  <>
                    <div className="midi-song-overview">
                      <h3 ref={previewHeading} tabIndex={-1}>
                        {song.name}
                      </h3>
                      <span>
                        {barCount} {barCount === 1 ? 'bar' : 'bars'} · {preview.scenes}{' '}
                        {preview.scenes === 1 ? 'scene' : 'scenes'} · {secondsText(duration)}
                        {' · '}
                        {openingMeter.numerator}/{openingMeter.denominator} opening meter
                      </span>
                    </div>
                    <label className="midi-song-tempo">
                      Import tempo
                      <select
                        value={tempo}
                        onChange={(e) => {
                          setTempo(e.target.value as 'source' | 'current');
                          setError('');
                        }}
                      >
                        <option value="source" disabled={!!preview.sourceTempoError}>
                          Follow file tempo map
                          {conductor?.tempo.length
                            ? ' · opens at ' + Number(conductor.tempo[0].bpm.toFixed(3)) + ' BPM'
                            : ''}
                        </option>
                        <option value="current">
                          Fixed project tempo · {props.currentBpm} BPM
                        </option>
                      </select>
                    </label>
                    <p className="midi-song-note">
                      {tempo === 'source'
                        ? 'Arrange keeps the file’s tempo and meter changes.'
                        : 'Arrange uses one fixed tempo and keeps the file’s meter changes.'}{' '}
                      Session clips and the phrase looper use {bpm} BPM.
                      {preview.sourceTempoError && <strong> {preview.sourceTempoError}</strong>}
                    </p>
                    <div className="midi-song-part-head">
                      <div>
                        <h4>Tracks to import</h4>
                        <span aria-live="polite">
                          {count} of {rows.length} selected
                          {rows.length > TRACK_LIMIT ? ` · maximum ${TRACK_LIMIT}` : ''}
                        </span>
                      </div>
                      {rows.length > TRACK_LIMIT && (
                        <button
                          type="button"
                          onClick={() => {
                            stopPreview();
                            setRows(rows.map((r) => ({ ...r, included: false })));
                          }}
                        >
                          Clear selection
                        </button>
                      )}
                    </div>
                    {rows.length > TRACK_LIMIT && (
                      <p className="midi-song-note">
                        Choose up to {TRACK_LIMIT} parts. Deselect a part to make room for another.
                      </p>
                    )}
                    <div className="midi-song-parts">
                      {preview.parts.slice(first, first + pageSize).map((part, i) => {
                        const row = rows[first + i],
                          sound = sounds.get(row.patchId),
                          label = labelFor(part, preview.liveSource ? first + i + 1 : undefined),
                          expanded = editing === part.id;
                        if (!row) return null;
                        return (
                          <section key={part.id} className="midi-song-part" aria-label={label}>
                            <div className="midi-song-row">
                              <label className="midi-song-inclusion">
                                <input
                                  type="checkbox"
                                  checked={row.included}
                                  disabled={applying || (!row.included && count >= TRACK_LIMIT)}
                                  aria-label={'Include ' + label}
                                  onChange={(e) => change(row.id, { included: e.target.checked })}
                                />
                                <span>
                                  <strong>{part.name}</strong>
                                  <small>
                                    {preview.liveSource ? 'Live MIDI track' : 'Channel ' + part.channel} · {part.noteCount.toLocaleString()}{' '}
                                    {part.noteCount === 1 ? 'note' : 'notes'}
                                  </small>
                                </span>
                              </label>
                              <button
                                type="button"
                                aria-label={'Edit sound for ' + label}
                                aria-expanded={expanded}
                                onClick={() => setEditing(expanded ? null : part.id)}
                              >
                                Edit sound
                                <ChevronDown size={13} aria-hidden="true" />
                              </button>
                            </div>
                            <div className="midi-song-voice">
                              <span>
                                {row.kind === 'drums' ? 'General MIDI percussion' : sound?.name}
                              </span>
                              {row.kind === 'synth' && props.onAudition && (
                                <button
                                  type="button"
                                  title="Play a short preset phrase"
                                  aria-label={'Audition sound for ' + label}
                                  onClick={() => void hear(row)}
                                >
                                  <Headphones size={13} aria-hidden="true" />
                                  Audition sound
                                </button>
                              )}
                            </div>
                            {expanded && (
                              <div className="midi-song-mapping">
                                <p>
                                  {preview.liveSource
                                    ? 'Live MIDI track · choose a Studio sound'
                                    : part.kind === 'drums'
                                    ? 'Source · General MIDI percussion'
                                    : 'Source · ' +
                                      part.programName +
                                      ' (GM ' +
                                      (part.program + 1) +
                                      ')'}
                                </p>
                                <label>
                                  Instrument
                                  <select
                                    aria-label={'Instrument for ' + label}
                                    value={row.kind}
                                    onChange={(e) =>
                                      change(row.id, {
                                        kind: e.target.value as SongPartChoice['kind'],
                                      })
                                    }
                                  >
                                    <option value="synth">Synthesizer</option>
                                    <option value="drums">General MIDI percussion</option>
                                  </select>
                                </label>
                                {row.kind === 'synth' && (
                                  <FactorySoundSelect
                                    key={row.id}
                                    label={'Sound for ' + label}
                                    value={sound ?? FACTORY_PRESETS[0]}
                                    onChange={(p) => change(row.id, { patchId: p.id })}
                                  />
                                )}
                                {row.kind === 'drums' && part.unmappedDrums > 0 && (
                                  <p>
                                    {part.unmappedDrums}{' '}
                                    {part.unmappedDrums === 1 ? 'strike uses' : 'strikes use'} the
                                    auxiliary percussion sound.
                                  </p>
                                )}
                                {row.kind === 'synth' && part.programChanges > 0 && (
                                  <p>
                                    This part changes programs during the file. Studio uses the
                                    selected sound for the whole track.
                                  </p>
                                )}
                              </div>
                            )}
                          </section>
                        );
                      })}
                    </div>
                    {pages > 1 && (
                      <div className="midi-song-pages">
                        <button
                          type="button"
                          disabled={page === 0}
                          onClick={() => {
                            setEditing(null);
                            setPage(page - 1);
                          }}
                        >
                          Previous parts
                        </button>
                        <span>
                          {page + 1} / {pages}
                        </span>
                        <button
                          type="button"
                          disabled={page === pages - 1}
                          onClick={() => {
                            setEditing(null);
                            setPage(page + 1);
                          }}
                        >
                          Next parts
                        </button>
                      </div>
                    )}
                    {warningList.length > 0 && (
                      <details>
                        <summary>Source notes ({warningList.length})</summary>
                        <ul>
                          {warningList.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                    <div className="midi-song-actions">
                      <button
                        type="button"
                        className="midi-song-primary"
                        disabled={!count || applying}
                        onClick={submit}
                      >
                        <AudioLines size={15} aria-hidden="true" />
                        {building
                          ? 'Preparing tracks…'
                          : applying
                            ? 'Importing…'
                            : 'Import selected tracks'}
                      </button>
                    </div>
                  </>
                )}
                {!reading && !direct && (
                  <details>
                    <summary>Supported MIDI files and example</summary>
                    <p>
                      Type 0 and 1 Standard MIDI Files up to 4 MiB. Import up to {TRACK_LIMIT} parts and
                      1,024 quarter notes into Studio scenes. Instrument sounds come from the synth
                      library and percussion kit.
                    </p>
                    <a href={exampleUrl} download={example.title + '.mid'}>
                      Download example MIDI
                    </a>
                  </details>
                )}
              </>
            )}
            {error && (
              <p className="midi-song-error" role="alert">
                {error}
              </p>
            )}
          </fieldset>
        </Dialog>
      )}
    </>
  );
}
