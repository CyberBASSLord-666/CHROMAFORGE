import { useEffect, useRef, useState } from 'react';
import { AudioLines } from 'lucide-react';
import { DesktopDownload } from '../ui/DesktopDownload';
import type { Phrase } from '../loop/phrase';
import { readTimelineAudio, inspectTimelineAudio, persistAudioBatch } from '../timeline/assets';
import { addTimelineTake, newTimelineTrack, type TimelineState } from '../timeline/model';
import { fileStem } from '../ui/Sessions';
import { hasNativeSession, localPlugin } from './session';
import { nativePerformance } from './performance';
import { parseNativePrint, type NativePrint } from './print';
import { liveSession } from './live';
import { LiveNativePanel } from './LiveNativePanel';
import type { SynthEngine } from '../audio';
import './native.css';
import type { NativeProgram } from './program';
import { nativeControlDefaults } from './trackInsert';

interface Plugin {
  name: string;
  manufacturer: string;
  id: string;
  kind: NativePrint['kind'];
  parameters: { id: string; name: string; value: number; display: string }[];
  program?: NativeProgram;
  programError?: string;
  hostCapabilities?: { version: number; embeddedPrograms: boolean };
}
type Result = { wav: Blob; name: string; settings: NativePrint };
interface Props {
  engine: SynthEngine;
  phrase: Phrase;
  timeline: TimelineState;
  cursor: number;
  disabled: boolean;
  onPlace: (next: TimelineState, track: string) => void;
  onWavReady: (wav: Blob, name: string) => void;
}
function Setup() {
  return (
    <>
      <p>Play or record through an installed instrument or effect on your own computer.</p>
      <ol>
        <li>
          Download and extract the desktop package. Open its <code>native</code> folder.
        </li>
        <li>
          Open <strong>Open Studio.cmd</strong> on Windows or <strong>Open Studio.command</strong> on macOS.
          On Linux, run <code>sh "native/Open Studio.command"</code> from the extracted folder.
          The picker shows the one-time setup commands if the companion needs them.
        </li>
        <li>
          Choose an installed instrument or effect, then <strong>Open studio</strong>. Keep its terminal open.
          The package includes the full guide in <code>docs/NATIVE-PLUGINS.md</code>.
        </li>
        <li>
          Go to <strong>Timeline → Native plug-in print</strong>. Open <strong>Live native monitoring</strong> to play, or choose a print source to render a WAV. To bring an existing project to this local address, export its project bundle first.
        </li>
      </ol>
      <DesktopDownload>Download desktop package</DesktopDownload>
    </>
  );
}
export function NativePrintPanel(props: Props) {
  const [open, setOpen] = useState(false),
    [retry, setRetry] = useState(0);
  const [plugin, setPlugin] = useState<Plugin>();
  const [program, setProgram] = useState<NativeProgram>();
  const [parameters, setParameters] = useState<Record<string, number>>(() => liveSession(props.engine).currentParameters());
  const programDefaults = plugin ? nativeControlDefaults({ id: plugin.id, name: plugin.name, kind: plugin.kind,
    parameters: {}, tail: 0, program }) : {};
  useEffect(() => {
    if (plugin) liveSession(props.engine).setControls(parameters, plugin.parameters.map((control) => ({
      ...control, value: programDefaults[control.id] ?? control.value,
    })));
  }, [parameters, plugin, program, props.engine]);
  const [source, setSource] = useState(''),
    [file, setFile] = useState<File>();
  const [tail, setTail] = useState(1),
    [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(),
    [added, setAdded] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const current = useRef(props);
  current.current = props;
  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => {
    if (!open || !hasNativeSession() || plugin) return;
    const controller = new AbortController();
    setStatus('Reading the local plug-in…');
    void localPlugin('plugin', { signal: controller.signal })
      .then((r) => r.json())
      .then((p: Plugin) => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(p.parameters) || p.parameters.length > 512)
          throw Error('Invalid plug-in description.');
        if (
          p.parameters.some(
            (control) =>
              !control ||
              typeof control.name !== 'string' ||
              typeof control.id !== 'string' ||
              typeof control.display !== 'string',
          ) ||
          new Set(p.parameters.map((control) => control.id)).size !== p.parameters.length
        )
          throw Error('The companion returned invalid plug-in controls.');
        const settings = parseNativePrint({
          ...p,
          parameters: Object.fromEntries(p.parameters.map((c) => [c.id, c.value])),
          tail: 1,
        });
        setPlugin(p);
        setProgram(settings.program);
        setSource(p.kind === 'effect' ? 'file' : 'phrase');
        setStatus('');
      })
      .catch((err) => {
        if (!controller.signal.aborted) setStatus(err.message);
      });
    return () => controller.abort();
  }, [open, retry, plugin]);

  async function work(action: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    try {
      await action(controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }
  async function render(signal: AbortSignal) {
    if (!plugin) return;
    if (program && !(plugin.hostCapabilities?.version === 2 && plugin.hostCapabilities.embeddedPrograms))
      throw Error('Launch the current desktop companion to restore the complete saved native program.');
    setStatus('Rendering through ' + plugin.name + '…');
    const settings = parseNativePrint({
      ...plugin,
      program,
      parameters: Object.fromEntries(
        plugin.parameters.map((p) => [
          p.id,
          Object.hasOwn(parameters, p.id) ? parameters[p.id] : programDefaults[p.id] ?? p.value,
        ]),
      ),
      tail,
    });
    let body: BodyInit, headers: Record<string, string>, label: string;
    if (plugin.kind === 'effect') {
      const asset = props.timeline.assets.find((a) => a.id === source);
      const wav = asset ? await readTimelineAudio(asset.id) : file;
      if (!wav) throw Error('Choose a WAV file or a project recording.');
      if (wav.size > 64 * 1024 * 1024) throw Error('Choose a WAV smaller than 64 MiB.');
      label = asset?.name ?? file!.name;
      body = wav;
      const encoded = JSON.stringify(parameters).replace(
        /[^\x20-\x7E]/g,
        (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
      );
      if (program || encoded.length > 16384) {
        const config = new TextEncoder().encode(JSON.stringify({ id: plugin.id, parameters, tail, program }));
        if (config.byteLength > 3.5 * 1024 * 1024) throw Error('These plug-in settings and program exceed their transfer allowance.');
        const prefix = new ArrayBuffer(4);
        new DataView(prefix).setUint32(0, config.byteLength);
        body = new Blob([prefix, config, wav]);
        headers = { 'Content-Type': 'application/x-chromaforge-effect' };
      } else {
        headers = {
          'Content-Type': 'audio/wav',
          'X-Chromaforge-Parameters': encoded,
          'X-Chromaforge-Tail': String(tail),
        };
      }
    } else {
      if (source === 'file' && (!file || file.size > 4 * 1024 * 1024))
        throw Error('Choose a MIDI file up to 4 MiB.');
      const bytes =
        source === 'file'
          ? new Uint8Array(await file!.arrayBuffer())
          : (await import('../loop/midiFile')).encodeMidiFile(props.phrase);
      body = JSON.stringify({ ...nativePerformance(bytes, tail), parameters, id: plugin.id, program });
      if (new Blob([body]).size > 7 * 1024 * 1024) throw Error('Choose a shorter MIDI passage or a smaller native program.');
      label = source === 'file' ? file!.name : 'Working phrase';
      headers = { 'Content-Type': 'application/json' };
    }
    const response = await localPlugin('render', { method: 'POST', body, headers, signal });
    const wav = await response.blob();
    const name =
      fileStem(label.replace(/\.[^.]+$/, '') + ' - ' + plugin.name).slice(0, 140) + '.wav';
    // Read the WAV container before making its download or placement available.
    const signature = new TextDecoder().decode(await wav.slice(0, 12).arrayBuffer());
    if (!signature.startsWith('RIFF') || !signature.endsWith('WAVE') || wav.size <= 44)
      throw Error('The companion returned an unreadable WAV.');
    signal.throwIfAborted();
    setAdded(false);
    setResult({ wav, name, settings });
    setStatus('Print ready. Open the WAV to listen and download, or add it to the timeline.');
  }
  async function place(signal: AbortSignal) {
    if (!result) return;
    const initial = current.current,
      { timeline, cursor } = initial;
    const prepared = await inspectTimelineAudio(result.wav, result.name, { signal });
    const track = newTimelineTrack(result.settings.name.slice(0, 120) + ' · print');
    const next = addTimelineTake(
      { ...timeline, tracks: [...timeline.tracks, track] },
      track.id,
      prepared.ref,
      cursor,
    );
    next.tracks.at(-1)!.takes[0].nativePrint = result.settings;
    await persistAudioBatch([prepared], false, signal);
    signal.throwIfAborted();
    if (current.current.timeline !== timeline || current.current.disabled)
      throw Error('The timeline changed. Choose the placement beat and add the print again.');
    current.current.onPlace(next, track.id);
    setAdded(true);
    setStatus(
      'Added a new track at beat ' +
        (cursor + 1).toFixed(2) +
        '. Undo restores the previous arrangement.',
    );
  }
  const saved = props.timeline.tracks
    .flatMap((t) => t.takes)
    .filter(
      (t) => t.nativePrint && t.nativePrint.id === plugin?.id && t.nativePrint.kind === plugin.kind,
    );
  const visible =
    plugin?.parameters.filter((p) =>
      (p.name + ' ' + p.id).toLowerCase().includes(query.toLowerCase()),
    ) ?? [];
  return (
    <details
      className="rack linear-export native-print"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <AudioLines size={17} /> Native plug-in print
      </summary>
      {open &&
        (!hasNativeSession() ? (
          <Setup />
        ) : !plugin ? (
          <>
            <p role="status">{status}</p>
            <button onClick={() => setRetry((n) => n + 1)}>Reconnect companion</button>
          </>
        ) : (
          <>
            <h3>{plugin.name}</h3>
            <p>
              {plugin.manufacturer} ·{' '}
              {plugin.kind === 'effect' ? 'Audio effect' : 'MIDI instrument'} · Local desktop
              companion
            </p>
            <LiveNativePanel engine={props.engine} kind={plugin.kind} parameters={parameters}
              native={{ id: plugin.id, program, supported: plugin.hostCapabilities?.version === 2 && plugin.hostCapabilities.embeddedPrograms === true }} />
            {program && <p>The full vendor program is retained with a printed take. Its installed plug-ins and external samples are still needed to edit it.</p>}
            {plugin.programError && <p role="status">{plugin.programError}</p>}
            <fieldset disabled={busy} className="native-controls">
              <label>
                Print source
                <select
                  value={source}
                  onChange={(e) => {
                    setSource(e.target.value);
                    setFile(undefined);
                  }}
                >
                  {plugin.kind === 'instrument' && <option value="phrase">Working phrase</option>}
                  <option value="file">
                    {plugin.kind === 'effect'
                      ? 'WAV from this computer'
                      : 'MIDI from this computer'}
                  </option>
                  {plugin.kind === 'effect' &&
                    props.timeline.assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </label>
              {source === 'file' && (
                <label>
                  {plugin.kind === 'effect' ? 'Input WAV' : 'Input MIDI'}
                  <input
                    type="file"
                    accept={plugin.kind === 'effect' ? '.wav' : '.mid,.midi'}
                    onChange={(e) => setFile(e.target.files?.[0])}
                  />
                </label>
              )}
              <label>
                Tail (seconds)
                <input
                  type="number"
                  min={0}
                  max={15}
                  step={0.1}
                  value={tail}
                  onChange={(e) => setTail(Math.min(15, Math.max(0, Number(e.target.value) || 0)))}
                />
              </label>
              {saved.length > 0 && (
                <label>
                  Recall settings from a print
                  <select
                    value=""
                    onChange={(e) => {
                      const print = saved.find((t) => t.id === e.target.value)?.nativePrint;
                      if (print) {
                        setParameters({ ...print.parameters });
                        setProgram(print.program);
                        setTail(print.tail);
                        setStatus('Recalled settings from this print.');
                      }
                    }}
                  >
                    <option value="">Choose a previous print</option>
                    {saved.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {plugin.parameters.length > 0 && (
                <details className="native-params">
                  <summary>Plug-in parameters ({plugin.parameters.length})</summary>
                  <label>
                    Find a parameter
                    <input
                      type="search"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setPage(0);
                      }}
                    />
                  </label>
                  {visible.slice(page * 32, (page + 1) * 32).map((p) => (
                    <label key={p.id}>
                      {p.name}
                      <span>
                        <input
                          type="range"
                          aria-label={p.name}
                          min="0"
                          max="1"
                          step="0.001"
                          value={parameters[p.id] ?? programDefaults[p.id] ?? p.value}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            setParameters((prev) => {
                              const next = { ...prev, [p.id]: v };
                              if (v === (programDefaults[p.id] ?? p.value)) delete next[p.id];
                              return next;
                            });
                          }}
                        />
                        <output>
                          {parameters[p.id] === undefined && (programDefaults[p.id] === undefined || programDefaults[p.id] === p.value)
                            ? p.display
                            : ((parameters[p.id] ?? programDefaults[p.id]) * 100).toFixed(1) + '%'}
                        </output>
                      </span>
                    </label>
                  ))}
                  {visible.length > 32 && (
                    <div>
                      <button disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                        Previous parameters
                      </button>
                      <span>
                        {' '}
                        {page * 32 + 1}–{Math.min(visible.length, (page + 1) * 32)} of{' '}
                        {visible.length}{' '}
                      </span>
                      <button
                        disabled={(page + 1) * 32 >= visible.length}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        Next parameters
                      </button>
                    </div>
                  )}
                  {!visible.length && <p>No parameters match your search.</p>}
                  <button onClick={() => setParameters({})}>Reset plug-in parameters</button>
                </details>
              )}
              <button
                className="primary"
                disabled={
                  source === 'file'
                    ? !file
                    : source === 'phrase'
                      ? !props.phrase.layers.some((l) =>
                          l.events.some((e) => e.event.type === 'noteOn'),
                        )
                      : !props.timeline.assets.some((a) => a.id === source)
                }
                onClick={() => void work(render)}
              >
                Render plug-in WAV
              </button>
              {source === 'phrase' && !props.phrase.layers.length && (
                <p>Record a phrase in Perform, or choose a MIDI file above.</p>
              )}
            </fieldset>
            {busy && (
              <button
                onClick={() => {
                  operation.current?.abort();
                  operation.current = null;
                  setBusy(false);
                  setStatus('Request cancelled.');
                }}
              >
                Cancel request
              </button>
            )}
            {result && (
              <div>
                <strong>{result.name}</strong>
                <button disabled={busy} onClick={() => props.onWavReady(result.wav, result.name)}>
                  Open printed WAV
                </button>
                <button disabled={busy || props.disabled || added} onClick={() => void work(place)}>
                  {added ? 'Added to timeline' : 'Place print at cursor'}
                </button>
              </div>
            )}
            <p role="status">{status}</p>
          </>
        ))}
    </details>
  );
}
