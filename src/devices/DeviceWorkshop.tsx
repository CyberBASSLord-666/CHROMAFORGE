import { liveDevicePlan } from './live';
import { reportLearnAction } from '../learn/model';
import type { Instrument } from '../instrument';
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown, GitBranch } from 'lucide-react';
import type { SynthEngine } from '../audio';
import { newId, type Patch } from '../model/types';
import { MAX_EVENTS, MAX_LAYERS, type Layer, type Phrase } from '../loop/phrase';
import type { PhraseLooper } from '../loop/PhraseLooper';
import { download } from '../ui/Sessions';
import type { DemoAudition } from '../studio/DemoAudition';
import { parseMidiDevice, parseMidiDevices, PHRASE_INPUT, DEVICE_EXAMPLES, MAX_DEVICE_NODES, MAX_DEVICE_FILE_BYTES, newNode, NODE_NAMES, type MidiDeviceProgram, type NodeKind } from './program';
import type { renderDevice } from './render';
import './workshop.css';

export interface DeviceWorkshopProps {
  looper: PhraseLooper;
  instrument: Instrument;
  audio: SynthEngine;
  patch: Patch;
  programs: MidiDeviceProgram[];
  onProgramsChange: (programs: MidiDeviceProgram[]) => void;
  notify: (message: string) => void;
}
const Editor = lazy(() => import('./GraphEditor'));
const messageOf = (e: unknown) => e instanceof Error ? e.message : 'The device could not complete that operation.';
const BLANK: Layer = { id: 'workshop-input', events: [] };
type Preview = { layer: Layer; expected: Layer[]; input: Layer; index: number; graph: MidiDeviceProgram; phrase: Phrase };

export function DeviceWorkshop(props: DeviceWorkshopProps) {
  const [open, setOpen] = useState(false), [visited, setVisited] = useState(false);
  return <details className="device-workshop" onToggle={e => {
    setOpen(e.currentTarget.open);
    if (e.currentTarget.open) setVisited(true);
  }}>
    <summary><GitBranch size={17} /><strong>MIDI device workshop</strong><span>Build note processors</span><ChevronDown size={16} /></summary>
    {visited && <WorkshopBody {...props} open={open} />}
  </details>;
}

function WorkshopBody({ looper, instrument, audio, patch, programs, onProgramsChange, notify, open }: DeviceWorkshopProps & { open: boolean }) {
  const snapshot = useSyncExternalStore(looper.subscribe, looper.getSnapshot);
  const activeDevice = useSyncExternalStore(instrument.liveDevices.subscribe, instrument.liveDevices.getSnapshot);
  const { phrase } = snapshot;
  const [graph, setGraph] = useState(() => activeDevice ?? DEVICE_EXAMPLES[0]);
  const [library, setLibrary] = useState(() => activeDevice ? 'project:' + activeDevice.id : 'factory:lantern-pulse');
  const [layerId, setLayerId] = useState('');
  const [status, setStatus] = useState(''), [error, setError] = useState('');
  const [result, setResult] = useState<Preview | null>(null), [playing, setPlaying] = useState(false);
  const [choice, setChoice] = useState<NodeKind>('transpose');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [history, setHistory] = useState<MidiDeviceProgram[]>([]);
  const audition = useRef<DemoAudition | null>(null), generation = useRef(0), upload = useRef<HTMLInputElement>(null);
  const operation = useRef<symbol | null>(null);
  const index = phrase.layers.findIndex(l => l.id === layerId);
  const selectedIndex = layerId === '__new' || !phrase.layers.length ? -1 : Math.max(0, index);
  const selected = phrase.layers[selectedIndex] ?? BLANK;
  const available = snapshot.mode === 'stopped';
  const ready = result?.graph === graph && result.expected === phrase.layers && result.input === selected && result.phrase.bars === phrase.bars && result.phrase.bpm === phrase.bpm ? result : null;
  const stop = () => {
    generation.current++;
    audition.current?.stop();
    audition.current = null;
    setPlaying(false);
  };
  useEffect(() => {
    return () => {
      generation.current++;
      operation.current = null;
      audition.current?.stop();
      audition.current = null;
    };
  }, []);
  useEffect(() => {
    stop();
    operation.current = null;
  }, [open, available, graph, selected, phrase.layers, phrase.bars, phrase.bpm, patch]);

  function reset(next: MidiDeviceProgram, libraryKey: string) {
    stop();
    operation.current = null;
    setGraph(next);
    setHistory([]);
    setResult(null);
    setError('');
    setStatus('');
    setLibrary(libraryKey);
    setConfirmDelete(false);
  }
  function edit(next: MidiDeviceProgram) {
    stop();
    operation.current = null;
    setHistory(previous => [...previous.slice(-23), graph]);
    setGraph(next);
    setResult(null);
    setError('');
    setStatus('');
    setConfirmDelete(false);
  }
  function changeLibrary(value: string) {
    const [kind, id] = value.split(':');
    const next = (kind === 'project' ? programs : DEVICE_EXAMPLES).find(p => p.id === id);
    if (next) reset(next, value);
  }
  function save(copy: boolean) {
    try {
      const current = !copy && library.startsWith('project:') && programs.some(p => p.id === graph.id);
      const saved = parseMidiDevice({ ...graph, id: current ? graph.id : 'user-' + newId() });
      const next = parseMidiDevices(current ? programs.map(p => p.id === saved.id ? saved : p) : [...programs, saved]);
      if (activeDevice?.id === saved.id) {
        if (looper.getSnapshot().mode !== 'stopped') throw Error('Stop the phrase before updating the device you are playing live.');
        instrument.setLiveDevice(saved);
      }
      onProgramsChange(next);
      reset(saved, 'project:' + saved.id);
      reportLearnAction('device-saved');
      setStatus('Device saved in this project. Export the project to carry it with your music.');
    } catch (e) { setError(messageOf(e)); }
  }
  function enableLive() {
    try {
      const existing = library.startsWith('project:') && programs.some(p => p.id === graph.id);
      const saved = parseMidiDevice({ ...graph, id: existing ? graph.id : 'user-' + newId() });
      liveDevicePlan(saved);
      const next = parseMidiDevices(existing ? programs.map(p => p.id === saved.id ? saved : p) : [...programs, saved]);
      instrument.setLiveDevice(saved);
      onProgramsChange(next);
      reset(saved, 'project:' + saved.id);
      reportLearnAction('device-saved');
      setStatus('Live device enabled. Play your controller or the onscreen keyboard. Record a phrase to keep the generated notes.');
    } catch (e) { setError(messageOf(e)); }
  }
  async function readFile(file: File | undefined) {
    if (!file) return;
    const token = Symbol();
    operation.current = token;
    try {
      if (!file.size || file.size > MAX_DEVICE_FILE_BYTES) throw Error('Choose a MIDI device JSON file up to 32 KiB.');
      const doc = await file.text();
      if (operation.current !== token) return;
      const next = parseMidiDevice(JSON.parse(doc));
      reset(next, 'file');
      setStatus('Device opened. Preview its output or save a copy in this project.');
    } catch (e) { if (operation.current === token) setError(messageOf(e)); }
  }
  function downloadDevice() {
    try {
      const program = parseMidiDevice(graph);
      const name = program.name.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 64) || 'midi-device';
      download(new Blob([JSON.stringify(program, null, 2)], { type: 'application/json' }), name + '.chromadevice.json');
      setError('');
      setStatus('MIDI device downloaded.');
    } catch (e) { setError(messageOf(e)); }
  }
  async function preview() {
    stop();
    const token = Symbol();
    operation.current = token;
    try {
      const render: typeof renderDevice = (await import('./render')).renderDevice;
      if (operation.current !== token) return;
      const layer = render(graph, selected, phrase.bars * 4);
      reportLearnAction('device-previewed');
      setResult({ layer, expected: phrase.layers, input: selected, index: selectedIndex, graph, phrase });
      setStatus(layer.events.some(e => e.event.type === 'noteOn') ? 'Preview ready. Listen, then apply the notes when they fit.' : 'No notes reach the output. Record a phrase, open Lantern Pulse, or adjust the connections.');
      setError('');
    } catch (e) { if (operation.current === token) { setError(messageOf(e)); setResult(null); } }
  }
  async function listen() {
    if (!ready) return;
    stop();
    const epoch = generation.current;
    setPlaying(true);
    try {
      const start = audio.start();
      const [{ DemoAudition }, { emptyStudio, newTrack }] = await Promise.all([
        import('../studio/DemoAudition'), import('../studio/model'), start,
      ]);
      if (generation.current !== epoch) return;
      const demo = new DemoAudition(audio, (s, error) => {
        if (generation.current !== epoch) return;
        setPlaying(!!s);
        if (error) setError(error);
      });
      audition.current = demo;
      const seconds = (phrase.bars * 4 * 60) / phrase.bpm;
      await demo.listen({ id: 'workshop', title: graph.name, style: '', description: '', focus: '',
        loadHint: '', bpm: phrase.bpm, seconds, trackCount: 1, build() {
          const song = emptyStudio(), scene = { ...song.scenes[0], bars: phrase.bars };
          const track = newTrack('synth', graph.name, patch);
          track.clips[scene.id] = { kind: 'synth', phrase: { ...phrase, layers: [ready.layer] } };
          return { ...song, scenes: [scene], tracks: [track], arrangement: [{ id: 'workshop-part', sceneId: scene.id, repeats: 1 }] };
        } });
    } catch (e) { if (generation.current === epoch) { setPlaying(false); setError(messageOf(e)); } }
  }
  function apply() {
    if (!ready) return;
    try {
      stop();
      const current = looper.getSnapshot().phrase;
      if (current.layers !== ready.expected || current.bars !== ready.phrase.bars) throw Error('The phrase changed. Preview again.');
      const next = [...current.layers];
      if (ready.index === -1) {
        if (next.length >= MAX_LAYERS) throw Error('The phrase has reached its layer limit.');
        next.push({ ...ready.layer, id: 'device-layer-' + newId() });
      } else next[ready.index] = ready.layer;
      if (next.reduce((count, l) => count + l.events.length, 0) > MAX_EVENTS) throw Error('The combined phrase exceeds its event limit.');
      looper.editLayers(ready.expected, next);
      reportLearnAction('device-applied');
      if (ready.index === -1) setLayerId(next.at(-1)!.id);
      setResult(null);
      const message = graph.name + ' applied. Play the phrase to hear it. Undo phrase edit restores the input.';
      setStatus(message);
      setError('');
      notify(message);
    } catch (e) { setError(messageOf(e)); }
  }
  const count = ready?.layer.events.filter(e => e.event.type === 'noteOn').length ?? 0;
  const editLabel = library.startsWith('project:');
  let liveReason = '';
  try { liveDevicePlan(graph); } catch (e) { liveReason = messageOf(e); }
  return <div className="dw-body" role="region" aria-label="MIDI device builder">
    <p>Start with Lantern Pulse to make notes from silence. For a recorded phrase, try Answering Fifths. Preview changes before applying them.</p>
    <div className="dw-settings">
      <label>Choose device<select aria-label="Choose MIDI device" value={library} onChange={e => changeLibrary(e.target.value)}>
        {library === 'file' && <option value="file">Imported device</option>}
        <optgroup label="Examples">{DEVICE_EXAMPLES.map(p => <option key={p.id} value={'factory:' + p.id}>{p.name}</option>)}</optgroup>
        {programs.length > 0 && <optgroup label="This project">{programs.map(p => <option key={p.id} value={'project:' + p.id}>{p.name}</option>)}</optgroup>}
      </select></label>
      <label>Input layer<select aria-label="Device input layer" value={selectedIndex < 0 ? '__new' : selected.id} onChange={e => { setLayerId(e.target.value); setResult(null); setStatus(''); }}>
        {phrase.layers.map((l, i) => <option value={l.id} key={l.id}>Layer {i + 1}</option>)}<option value="__new">New empty layer</option>
      </select></label>
      <label>Device name<input maxLength={64} value={graph.name} onChange={e => edit({ ...graph, name: e.target.value })} /></label>
    </div>
    <Suspense fallback={<p>Opening graph editor…</p>}><Editor graph={graph} edit={edit} /></Suspense>
    <div className="dw-actions">
      <label>New processor<select aria-label="New processor" value={choice} onChange={e => setChoice(e.target.value as NodeKind)}>{Object.entries(NODE_NAMES).map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}</select></label>
      <button disabled={graph.nodes.length >= MAX_DEVICE_NODES} onClick={() => {
        let n = 1;
        while (graph.nodes.some(node => node.id === 'n' + n)) n++;
        const node = newNode(choice, 'n' + n, graph.output);
        edit({ ...graph, nodes: [...graph.nodes, node], output: node.id });
      }}>Add processor</button>
      <button disabled={!history.length} onClick={() => {
        stop(); setGraph(history[history.length - 1]); setHistory(history.slice(0, -1)); setResult(null); setStatus('Device edit undone.'); setError('');
      }}>Undo device edit</button>
    </div>
    <div className="dw-result">
      <div className="dw-actions"><button className="dw-primary" disabled={!available} onClick={() => void preview()}>Preview output</button>
        <button disabled={!ready || !count || !available} onClick={() => playing ? stop() : void listen()}>{playing ? 'Stop preview' : 'Listen to output'}</button>
        <button disabled={!ready || !available || (selectedIndex === -1 && !count)} onClick={apply}>Apply to phrase</button>
        <button disabled={!available || !looper.canUndoEdit} onClick={() => { stop(); looper.undoEdit(); setResult(null); setStatus('Phrase edit undone.'); }}>Undo phrase edit</button>
      </div>
      {!available && <p>Stop the phrase transport to preview or edit its notes.</p>}
      {ready && <p aria-label="Device result">{count} output {count === 1 ? 'note' : 'notes'} · {ready.phrase.bars} {ready.phrase.bars === 1 ? 'bar' : 'bars'} · {ready.phrase.bpm} BPM</p>}
      {ready && !count && selected.events.some(e => e.event.type === 'noteOn') && <p>Applying this result removes the input layer’s notes.</p>}
    </div>
    <details className="dw-live"><summary>Play a device live</summary><p>A live device processes your keyboard or controller before the synth, arpeggiator and phrase recorder. Choose One-key Minor Seventh to play four notes with one key, or try Dorian Drift for seeded variations in D Dorian.</p>
      <p aria-label="Active live MIDI device">{activeDevice ? 'Live device · ' + activeDevice.name : 'Live device off'}</p>
      <div className="dw-actions"><button disabled={!!liveReason || !available} onClick={enableLive}>Enable this live device</button><button disabled={!activeDevice || !available} onClick={() => {
        instrument.setLiveDevice(null); setError(''); setStatus('Live device off. Your keys now play directly.');
      }}>Turn off live device</button></div>
      {liveReason && <small>{liveReason}</small>}
    </details>
    <div className="dw-actions"><button disabled={!available && editLabel && activeDevice?.id === graph.id} onClick={() => save(false)}>{editLabel ? 'Update project device' : 'Save device to project'}</button>
      {editLabel && <><button onClick={() => save(true)}>Save as a copy</button><button disabled={!available && activeDevice?.id === graph.id} onClick={() => {
        if (!confirmDelete) { setConfirmDelete(true); return; }
        if (activeDevice?.id === graph.id) instrument.setLiveDevice(null);
        onProgramsChange(programs.filter(p => p.id !== graph.id)); reset(DEVICE_EXAMPLES[0], 'factory:lantern-pulse'); setStatus('Project device removed. Previously applied notes remain in the phrase.');
      }}>{confirmDelete ? 'Confirm remove device' : 'Remove project device'}</button></>}
      <button onClick={downloadDevice}>Download device</button><button onClick={() => upload.current?.click()}>Open device file</button>
      <input type="file" ref={upload} hidden accept=".json" aria-label="Open MIDI device file" onChange={e => { void readFile(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
    <details><summary>Workshop guide</summary><ol><li>Choose a device and an input layer. A step sequence supplies its own notes.</li>
      <li>Add processors in signal order. Open a node and choose its inputs. Select two inputs to layer both branches. The output selector chooses what you hear.</li>
      <li>Choose Preview output, then Listen to output to audition up to 20 seconds. The audition uses the current patch and stays outside the recorder.</li>
      <li>Apply to phrase writes editable notes. Use Copy instrument phrase + sound in Studio, or save notes back when editing an existing clip.</li>
      <li>Choose One-key Minor Seventh, open Chord harmonizer and select Major triad. Enable the live device and play C to hear C, E and G. Update project device applies later edits.</li>
      <li>In Dorian Drift, Random pitch varies the played notes and Scale and pitch map brings them into the key. Choose Custom map to redirect or mute individual keys across octaves.</li>
      <li>Save device to project stores the graph with the session. Download device shares the graph separately.</li></ol>
      <p>Delay wraps attacks around the loop. Key pressure, slide and bend attached to notes follow them through the graph. Pedal, channel controls and synth automation keep their original timing.</p></details>
    {status && <p role="status">{status}</p>}{error && <p role="alert">{error}</p>}
  </div>;
}
