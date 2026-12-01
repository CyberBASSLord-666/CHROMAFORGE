import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { SynthEngine } from '../audio';
import type { StudioPlayback } from '../studio/playback';
import type { StudioTrack, StudioState } from '../studio/model';
import { hasNativeSession } from './session';
import { liveTrackRack } from './liveTrackRack';
import { nativeControlDefaults, readTrackEffect, readTrackEffects } from './trackInsert';
import type { MonitorPatch } from './monitorPatch';
import { nativeMonitorIdentity } from './print';
import { NativeAutomationEditor } from './NativeAutomationEditor';
import { reportLearnAction } from '../learn/model';

type Props = {
  onReveal?: () => void;
  engine: SynthEngine;
  player: StudioPlayback;
  studio: StudioState;
  onChange: (next: StudioState) => void;
  startAudio: () => Promise<void>;
};
type Effect = Awaited<ReturnType<typeof readTrackEffect>>;

export function LiveTrackRackPanel({ engine, player, studio, onChange, startAudio, onReveal }: Props) {
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (onReveal && panel.current) {
      panel.current.open = true;
      panel.current.querySelector('summary')?.focus();
      onReveal();
    }
  }, [onReveal]);
  const rack = liveTrackRack(engine, player);
  const state = useSyncExternalStore(rack.subscribe, rack.read);
  const playing = useSyncExternalStore(
    player.subscribe,
    () => player.getSnapshot().mode !== 'stopped',
  );
  const [opened, setOpened] = useState(false),
    [attempt, retry] = useState(0);
  const [effects, setEffects] = useState<Effect[]>([]);
  const [chosen, setChosen] = useState('');
  const [error, setError] = useState(''),
    [starting, setStarting] = useState(false);
  const [buffer, setBuffer] = useState('512:3'),
    [selected, setSelected] = useState('');
  const [param, setParam] = useState(''),
    [query, setQuery] = useState('');
  const [editLevel, setEditLevel] = useState<string | null>(null);
  const configured = studio.tracks.filter((t) => t.nativeMonitor);
  const channel = configured.find((t) => t.id === selected) ?? configured[0];
  const adding = effects.find((e) => e.plugin.id === chosen) ?? effects[0];
  const effect = effects.find((e) => e.plugin.id === channel?.nativeMonitor?.effect.id) ?? adding;
  const key = effect?.controls.find((p) => p.id === param) ?? effect?.controls[0];
  const live = state.mode === 'running',
    busy = starting || state.mode === 'starting';
  const current = channel?.nativeMonitor;
  const programDefaults = current ? nativeControlDefaults({ ...current.effect, parameters: {} }) : {};
  const controls = effect?.controls.map((p) => ({ ...p, value: programDefaults[p.id] ?? p.value })) ?? [];
  const meters = state.channels.find((c) => c.trackId === channel?.id);
  const mismatched = configured.filter((t) => !effects.some((e) => e.plugin.id === t.nativeMonitor!.effect.id));
  const unavailable = configured.some((t) => t.midiOut || t.frozen);
  const outdated = configured.some((t) => {
    const host = effects.find((e) => e.plugin.id === t.nativeMonitor!.effect.id);
    return host && ((t.nativeMonitor!.effect.program && !host.embeddedPrograms) ||
      (t.nativeMonitor!.effect.automation?.length && !host.parameterScheduling));
  });
  const needle = query.trim().toLocaleLowerCase();
  const matches = studio.tracks.filter((t) => t.name.toLocaleLowerCase().includes(needle));
  useEffect(() => {
    if (!opened || !hasNativeSession()) return;
    const ac = new AbortController();
    setError('');
    void readTrackEffects(ac.signal)
      .then((v) => {
        if (!ac.signal.aborted) setEffects(v);
      })
      .catch((e) => {
        if (!ac.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      });
    return () => ac.abort();
  }, [opened, attempt]);
  useEffect(() => setEditLevel(null), [channel?.id, key?.id, current]);
  function update(track: StudioTrack, value: MonitorPatch | undefined) {
    const { nativeMonitor: old, ...rest } = track;
    void old;
    onChange({
      ...studio,
      tracks: studio.tracks.map((t) =>
        t.id !== track.id ? t : value ? { ...rest, nativeMonitor: value } : rest,
      ),
    });
  }
  function adjust(value: number) {
    if (
      !channel ||
      !current ||
      !key ||
      !effect ||
      current.effect.id !== effect.plugin.id ||
      !Number.isFinite(value)
    )
      return;
    const pos = Math.max(0, Math.min(1, value / 100));
    const parameters = { ...current.effect.parameters, [key.id]: pos };
    if (live) rack.setControls(channel.id, parameters, controls);
    update(channel, { ...current, effect: { ...current.effect, parameters } });
    setEditLevel(null);
  }
  function bypass() {
    if (!channel || !current) return;
    const next = !current.bypass;
    if (live) rack.bypass(channel.id, next);
    update(channel, { effect: current.effect, ...(next ? { bypass: true as const } : {}) });
  }
  async function start() {
    if (
      !effect ||
      busy ||
      playing ||
      !configured.length ||
      configured.length > 4 ||
      mismatched.length ||
      unavailable || outdated
    )
      return;
    setStarting(true);
    setError('');
    try {
      await startAudio();
      const [frames, lead] = buffer.split(':').map(Number);
      await rack.start(
        Object.fromEntries(configured.map((t) => [t.id, nativeMonitorIdentity(t.nativeMonitor!.effect)])),
        configured.map((t) => ({ trackId: t.id, pluginId: t.nativeMonitor!.effect.id,
          parameters: t.nativeMonitor!.effect.parameters, program: t.nativeMonitor!.effect.program,
          defaults: effects.find((e) => e.plugin.id === t.nativeMonitor!.effect.id)!.controls.map((p) => ({
            ...p, value: nativeControlDefaults({ ...t.nativeMonitor!.effect, parameters: {} })[p.id] ?? p.value,
          })) })),
        frames,
        lead,
      );
      if (rack.read().mode === 'running') {
        for (const t of configured) if (t.nativeMonitor?.bypass) rack.bypass(t.id, true);
        reportLearnAction('native-rack');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  }
  return (
    <details
      ref={panel}
      className="song-locators native-track-rack"
      onToggle={(e) => setOpened(e.currentTarget.open)}
    >
      <summary>
        Live track effects {live && <span>{state.channels.length} monitoring</span>}
      </summary>
      <p>
        Monitor up to four Studio tracks through independently selected desktop effect chains. Record
        WAV captures this monitor mix. Print each insert to keep its processed sound in offline exports and portable projects.
      </p>
      {!hasNativeSession() ? (
        <>
          <p>
            Open the desktop companion and authorize the installed effect chains to monitor. The project keeps their assignments, optional full programs and automation between sessions.
          </p>
          {configured.length > 0 && (
            <ul aria-label="Saved track effects">
              {configured.map((t) => (
                <li key={t.id}>
                  {t.name} · {t.nativeMonitor!.effect.name}
                  {t.nativeMonitor!.bypass && ' · bypassed'}{' '}
                  <button
                    type="button"
                    disabled={playing}
                    aria-label={'Remove effect assignment from ' + t.name}
                    onClick={() => update(t, undefined)}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <>
          {!effect && !error && opened && <p role="status">Reading the desktop effect…</p>}
          {effect && (
            <>
              <p>
                <strong>{effect.plugin.name}</strong>
              </p>
              <fieldset disabled={busy || live || playing}>
                <legend>Tracks to monitor</legend>
                <label>Chain for newly assigned tracks{' '}<select value={adding?.plugin.id ?? ''} onChange={(e) => setChosen(e.target.value)}>
                  {effects.map((entry) => <option key={entry.plugin.id} value={entry.plugin.id}>{entry.plugin.name}</option>)}
                </select></label>
                {studio.tracks.length > 8 && (
                  <label>
                    Find a track{' '}
                    <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
                  </label>
                )}
                <div className="native-rack-tracks">
                  {matches.map((t) => (
                    <div key={t.id}><label>
                      <input
                        type="checkbox"
                        checked={!!t.nativeMonitor}
                        disabled={
                          !t.nativeMonitor && (configured.length >= 4 || !!t.midiOut || !!t.frozen)
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            update(t, {
                              effect: {
                                ...adding.plugin,
                                parameters: { ...adding.plugin.parameters },
                              },
                            });
                            setSelected(t.id);
                            reportLearnAction('native-chain-assigned');
                          } else update(t, undefined);
                        }}
                      />
                      {t.name}
                      {t.midiOut
                        ? ' · external MIDI'
                        : t.frozen
                          ? ' · unfreeze track'
                          : ''}
                    </label>
                    {t.nativeMonitor && <label>Effect chain for {t.name}{' '}<select value={t.nativeMonitor.effect.id}
                      onChange={(e) => {
                        const picked = effects.find((entry) => entry.plugin.id === e.target.value);
                        if (picked) {
                          update(t, { effect: { ...picked.plugin, parameters: {} } });
                          reportLearnAction('native-chain-assigned');
                        }
                      }}>
                      {!effects.some((entry) => entry.plugin.id === t.nativeMonitor!.effect.id) && <option value={t.nativeMonitor.effect.id}>{t.nativeMonitor.effect.name} · authorize in launcher</option>}
                      {effects.map((entry) => <option key={entry.plugin.id} value={entry.plugin.id}>{entry.plugin.name}</option>)}
                    </select></label>}</div>
                  ))}
                </div>
                {!matches.length && <p>No matching Studio tracks.</p>}
                <label>
                  Monitoring buffer{' '}
                  <select value={buffer} onChange={(e) => setBuffer(e.target.value)}>
                    <option value="256:3">Low latency · 256 frames</option>
                    <option value="512:3">Responsive · 512 frames</option>
                    <option value="1024:4">Balanced · 1,024 frames</option>
                    <option value="2048:6">Roomy · 2,048 frames</option>
                  </select>
                </label>
              </fieldset>
              {mismatched.length > 0 && (
                <p role="status">
                  Authorize every saved effect chain in the desktop launcher, select an available chain for its track, or remove the assignment.
                </p>
              )}
              {outdated && <p role="status">This companion cannot restore the saved program or automation. Launch the desktop companion bundled with this version.</p>}
              <p>The native host routes one stereo main bus per chain. Native sidechain inputs and auxiliary output buses are unavailable.</p>
              {unavailable && (
                <p role="status">
                  Unfreeze the assigned tracks and switch them to internal audio, or uncheck them to
                  continue.
                </p>
              )}
              {channel && (
                <fieldset disabled={busy}>
                  <legend>Channel effect</legend>
                  <label>
                    Effect channel{' '}
                    <select value={channel.id} onChange={(e) => setSelected(e.target.value)}>
                      {configured.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {current?.effect.id === effect.plugin.id && key && (
                    <>
                      <label>
                        Live parameter{' '}
                        <select value={key.id} onChange={(e) => setParam(e.target.value)}>
                          {effect.controls.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Live parameter percent{' '}
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.1"
                          value={
                            editLevel ??
                            Number(
                              ((current.effect.parameters[key.id] ?? programDefaults[key.id] ?? key.value) * 100).toFixed(2),
                            )
                          }
                          onChange={(e) => setEditLevel(e.target.value)}
                          onBlur={(e) => {
                            if (editLevel !== null && e.target.value !== '')
                              adjust(e.target.valueAsNumber);
                            else setEditLevel(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') e.currentTarget.blur();
                          }}
                        />
                      </label>
                      {current.effect.automation?.some((lane) => lane.parameter === key.id) &&
                        <p>This field sets the base value. Arrangement playback follows this parameter’s automation lane.</p>}
                    </>
                  )}
                  <button type="button" aria-pressed={!!current?.bypass} onClick={bypass}>
                    Bypass channel effect
                  </button>
                  {current?.effect.id === effect.plugin.id && <>
                    <p>{current.effect.program ? 'The project contains the complete vendor program for this chain. Its installed plug-ins and external sample libraries are still required to edit it.' : 'This assignment uses the desktop program. Print the insert to carry its sound without the plug-in.'}</p>
                    {effect.programError && <p role="status">{effect.programError}</p>}
                    <label><input type="checkbox" checked={!!current.effect.program} disabled={live || busy || (!current.effect.program && !effect.plugin.program)}
                      onChange={(e) => {
                        update(channel, { ...current, effect: { ...current.effect, program: e.target.checked ? effect.plugin.program : undefined } });
                        if (e.target.checked && effect.plugin.program) reportLearnAction('native-program');
                      }} /> Keep full native program with project</label>
                    {effect.plugin.program && <button type="button" disabled={live || busy} onClick={() => {
                      update(channel, { ...current, effect: { ...current.effect, program: effect.plugin.program } });
                      reportLearnAction('native-program');
                    }}>Use current desktop program</button>}
                    {!effect.parameterScheduling && <p>Use the current desktop companion to edit and play native parameter automation.</p>}
                    <NativeAutomationEditor effect={current.effect} controls={controls} disabled={busy || !effect.parameterScheduling}
                      onChange={(next) => update(channel, { ...current, effect: next })} />
                  </>}
                  {live && meters && (
                    <details className="channel-monitor-readings">
                      <summary>Channel measurements</summary>
                      <dl>
                        <dt>Plug-in delay</dt>
                        <dd>{meters.latencyFrames} frames</dd>
                        <dt>Last block round trip</dt>
                        <dd>{meters.roundTrip.toFixed(1)} ms</dd>
                        <dt>Missed blocks</dt>
                        <dd>{meters.underruns}</dd>
                        <dt>Effect output peak</dt>
                        <dd>
                          {meters.peak > 0
                            ? (20 * Math.log10(meters.peak)).toFixed(1) + ' dBFS'
                            : 'Silent'}
                        </dd>
                      </dl>
                      <p>
                        If missed blocks keep increasing, stop monitoring and select a larger
                        buffer.
                      </p>
                    </details>
                  )}
                </fieldset>
              )}
              {live || state.mode === 'starting' ? (
                <button type="button" onClick={() => rack.stop()}>
                  Stop live track monitoring
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    busy ||
                    playing ||
                    !configured.length ||
                    configured.length > 4 ||
                    !!mismatched.length ||
                    unavailable || outdated
                  }
                  onClick={() => void start()}
                >
                  Start live track monitoring
                </button>
              )}
              {playing && !live && <p>Stop Studio playback before starting monitoring.</p>}
            </>
          )}
          {error && (
            <p role="status">
              {error}{' '}
              <button type="button" onClick={() => retry((n) => n + 1)}>
                Retry effect connection
              </button>
            </p>
          )}
          {state.message && <p role="status">{state.message}</p>}
          {live && (
            <p>
              Aligned monitoring delay {state.totalFrames.toLocaleString()} frames ·{' '}
              {((1000 * state.totalFrames) / state.rate).toFixed(1)} ms
            </p>
          )}
        </>
      )}
    </details>
  );
}
