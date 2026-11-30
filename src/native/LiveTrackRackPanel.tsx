import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { SynthEngine } from '../audio';
import type { StudioPlayback } from '../studio/playback';
import type { StudioTrack, StudioState } from '../studio/model';
import { hasNativeSession } from './session';
import { liveTrackRack } from './liveTrackRack';
import { readTrackEffect } from './trackInsert';
import type { MonitorPatch } from './monitorPatch';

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
  const [effect, setEffect] = useState<Effect>();
  const [error, setError] = useState(''),
    [starting, setStarting] = useState(false);
  const [buffer, setBuffer] = useState('512:3'),
    [selected, setSelected] = useState('');
  const [param, setParam] = useState(''),
    [query, setQuery] = useState('');
  const [editLevel, setEditLevel] = useState<string | null>(null);
  const configured = studio.tracks.filter((t) => t.nativeMonitor);
  const channel = configured.find((t) => t.id === selected) ?? configured[0];
  const key = effect?.controls.find((p) => p.id === param) ?? effect?.controls[0];
  const live = state.mode === 'running',
    busy = starting || state.mode === 'starting';
  const current = channel?.nativeMonitor;
  const meters = state.channels.find((c) => c.trackId === channel?.id);
  const mismatched = configured.filter((t) => t.nativeMonitor!.effect.id !== effect?.plugin.id);
  const unavailable = configured.some((t) => t.midiOut || t.frozen);
  const needle = query.trim().toLocaleLowerCase();
  const matches = studio.tracks.filter((t) => t.name.toLocaleLowerCase().includes(needle));
  useEffect(() => {
    if (!opened || !hasNativeSession()) return;
    const ac = new AbortController();
    setError('');
    void readTrackEffect(ac.signal)
      .then((v) => {
        if (!ac.signal.aborted) setEffect(v);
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
    if (live) rack.setControls(channel.id, parameters, effect.controls);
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
      unavailable
    )
      return;
    setStarting(true);
    setError('');
    try {
      await startAudio();
      const [frames, lead] = buffer.split(':').map(Number);
      await rack.start(
        effect.plugin.id,
        configured.map((t) => ({ trackId: t.id, parameters: t.nativeMonitor!.effect.parameters })),
        frames,
        lead,
        effect.controls,
      );
      if (rack.read().mode === 'running')
        for (const t of configured) if (t.nativeMonitor?.bypass) rack.bypass(t.id, true);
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
        Monitor up to four Studio tracks through separate instances of the desktop effect. Record
        WAV captures this monitor mix. For an offline song export, print the effect on each track.
      </p>
      {!hasNativeSession() ? (
        <>
          <p>
            Open the desktop companion and choose an effect chain to monitor. The project keeps its
            assignments between sessions.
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
                {studio.tracks.length > 8 && (
                  <label>
                    Find a track{' '}
                    <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
                  </label>
                )}
                <div className="native-rack-tracks">
                  {matches.map((t) => (
                    <label key={t.id}>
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
                                ...effect.plugin,
                                parameters: { ...effect.plugin.parameters },
                              },
                            });
                            setSelected(t.id);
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
                  ))}
                </div>
                {!matches.length && <p>No matching Studio tracks.</p>}
                <label>
                  Monitoring buffer{' '}
                  <select value={buffer} onChange={(e) => setBuffer(e.target.value)}>
                    <option value="512:3">Responsive · 512 frames</option>
                    <option value="1024:4">Balanced · 1,024 frames</option>
                    <option value="2048:6">Roomy · 2,048 frames</option>
                  </select>
                </label>
              </fieldset>
              {mismatched.length > 0 && (
                <p role="status">
                  Open the saved effect chain or uncheck its tracks before assigning this chain.
                </p>
              )}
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
                              ((current.effect.parameters[key.id] ?? key.value) * 100).toFixed(2),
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
                    </>
                  )}
                  <button type="button" aria-pressed={!!current?.bypass} onClick={bypass}>
                    Bypass channel effect
                  </button>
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
                    unavailable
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
