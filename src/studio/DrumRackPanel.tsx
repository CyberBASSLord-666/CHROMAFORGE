import { useEffect, useRef, useState } from 'react';
import type { MidiManager } from '../midi/manager';
import { reportLearnAction } from '../learn/model';
import { DEFAULT_PAD_FILTER, MAX_DRUM_PADS, drumRackEffectCount, setDrumPad, type DrumPad } from './drumRack';
import { MAX_EFFECT_UNITS } from './trackEffects';
import { ASSET_LIMIT, emptySteps, parseStudio, type DrumClip, type StudioAsset, type StudioState, type StudioTrack } from './model';
import { drumHits, gmDrumName, STEP_NOTES } from './percussion';
import type { StudioPlayback } from './playback';
import { ChannelStrip } from './ChannelStrip';
import './drum-rack.css';

function toggleStep(clip: DrumClip | undefined, note: number, index: number): DrumClip {
  const lane = STEP_NOTES.findIndex(n => n === note);
  if (lane >= 0 && !clip?.hits) {
    const steps = clip?.steps ?? emptySteps();
    return { kind: 'drums', steps: steps.map((row, r) => r !== lane ? row : row.map((v, s) => s === index ? !v : v)) };
  }
  const beats = clip?.hits ? clip.beats : 4;
  const hits = clip ? drumHits(clip) : [];
  const beat = index / 4;
  const present = hits.some(hit => hit.note === note && Math.abs(hit.beat - beat) < 1e-7);
  return { kind: 'drums', beats, hits: present
    ? hits.filter(hit => !(hit.note === note && Math.abs(hit.beat - beat) < 1e-7))
    : [...hits, { beat, note, velocity: 110 }].sort((a, b) => a.beat - b.beat) };
}

function PadParameter({ label, value, min, max, step = 1, disabled, onCommit }: {
  label: string; value: number; min: number; max: number; step?: number; disabled: boolean; onCommit: (value: number) => void;
}) {
  return <label>{label}<input key={value} type="number" aria-label={label} min={min} max={max} step={step}
    disabled={disabled} defaultValue={value} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    onBlur={e => {
      const el = e.currentTarget;
      if (!el.validity.valid || !Number.isFinite(el.valueAsNumber)) {
        el.reportValidity(); el.value = String(value);
      } else if (el.valueAsNumber !== value) onCommit(el.valueAsNumber);
    }} /></label>;
}

interface Props {
  studio: StudioState;
  track: StudioTrack;
  scene: string;
  player: StudioPlayback;
  midi?: MidiManager;
  playing: boolean;
  change: (studio: StudioState) => void;
}

export function DrumRackPanel({ studio, track, scene, player, midi, playing, change }: Props) {
  const [open, setOpen] = useState(false), [note, setNote] = useState(36);
  const [armed, setArmed] = useState(false), [arming, setArming] = useState(false);
  const [busy, setBusy] = useState(false), [status, setStatus] = useState(''), [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null), epoch = useRef(0), generation = useRef(0);
  const latest = useRef({ track, studio, playing, change });
  latest.current = { track, studio, playing, change };
  const pads = track.drumRack ?? [];
  const selected = pads.find(p => p.note === note);
  const notes = [...new Set<number>([...STEP_NOTES, ...pads.map(p => p.note), note])].sort((a, b) => a - b);
  const filter = selected?.filter ?? DEFAULT_PAD_FILTER;
  const assetName = (id: string) => studio.assets.find(a => a.id === id)?.name ?? 'Missing source';
  const name = (n: number) => {
    const p = pads.find(p => p.note === n);
    return p ? assetName(p.assetId) : gmDrumName(n);
  };
  const clip = track.clips[scene]?.kind === 'drums' ? track.clips[scene] as DrumClip : undefined;
  const hits = clip ? drumHits(clip) : [];
  function fail(e: unknown) { setError(e instanceof Error ? e.message : 'The drum pad could not complete this operation.'); }
  function disarm() { epoch.current++; setArmed(false); setArming(false); player.stopSampleAudition(); }
  useEffect(() => {
    const hidden = () => { if (document.hidden) disarm(); };
    window.addEventListener('blur', disarm);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      generation.current++; epoch.current++; player.stopSampleAudition();
      window.removeEventListener('blur', disarm); document.removeEventListener('visibilitychange', hidden);
    };
  }, [player]);
  function play(n: number, value = 0.9, hardware = false) {
    setNote(n); setError('');
    const token = generation.current;
    void player.auditionDrumPad(track.id, n, value, hardware).catch(e => { if (generation.current === token) fail(e); });
  }
  const live = useRef(play);
  live.current = play;
  useEffect(() => {
    if (!midi || !armed || !open) return;
    return midi.routeSamplePads((n, v) => {
      if (!STEP_NOTES.some(d => d === n) && !latest.current.track.drumRack?.some(p => p.note === n)) return false;
      live.current(n, v, true);
      return true;
    }, () => player.stopSampleAudition());
  }, [armed, open, midi, player]);
  async function arm() {
    if (arming || armed) { disarm(); return; }
    const token = ++epoch.current;
    setArming(true); setError('');
    try { await player.prepareDrumPads(track.id); if (token === epoch.current) setArmed(true); }
    catch(e) { if (token === epoch.current) fail(e); }
    finally { if (token === epoch.current) setArming(false); }
  }
  function commit(pad: DrumPad | undefined, imported?: StudioAsset) {
    const now = latest.current;
    if (now.playing || player.getSnapshot().mode !== 'stopped') throw Error('Stop Studio before changing pad assignments.');
    const next = setDrumPad(now.studio, now.track.id, note, pad, imported);
    now.change(parseStudio(next));
    setError('');
    setStatus(pad ? 'MIDI ' + note + ' uses ' + next.assets.find(a => a.id === pad.assetId)!.name + '.' : 'MIDI ' + note + ' uses its factory drum.');
  }
  async function importFile(input: File) {
    const token = ++generation.current, previous = selected;
    setBusy(true); setError(''); disarm();
    try {
      // Budget after reclaiming the previous pad, unless another track or pad still needs it.
      const remaining = setDrumPad(studio, track.id, note).assets;
      const imported = await player.importSample(input, remaining);
      if (token !== generation.current) return;
      const current = latest.current.track.drumRack?.find(p => p.note === note);
      if (previous?.assetId !== current?.assetId)
        throw Error('The pad changed during import. Choose its sample again.');
      commit({ ...current, note, assetId: imported.id, gain: current?.gain ?? 1 }, imported);
    } catch(e) { if (token === generation.current) fail(e); }
    finally { if (token === generation.current) setBusy(false); }
  }
  const disabled = busy || playing;
  return <details className="drum-rack" onToggle={e => {
    setOpen(e.currentTarget.open);
    if (!e.currentTarget.open) disarm();
  }}>
    <summary>Sample drum rack <small>{pads.length} / {MAX_DRUM_PADS} custom pads</small></summary>
    {open && <section aria-label="Sample drum rack">
      <p>Give each key its own sound. Select a MIDI key, load a short sample, then play its pad or add steps in the pattern.</p>
      <div className="rack-pads" role="group" aria-label="Play drum pads" onKeyDown={e => {
        const index = Number(e.key) - 1;
        if (!e.altKey && !e.ctrlKey && !e.metaKey && /^[1-9]$/.test(e.key) && index < notes.length) {
          e.preventDefault(); e.stopPropagation(); if (!e.repeat) play(notes[index]);
        }
      }}>
        {notes.map((n, i) => <button key={n} className="rack-pad" aria-label={'Play drum pad ' + n} aria-pressed={n === note} onClick={() => play(n)}>
          <b>{n}</b> {name(n)}{i < 9 && <small>Key {i + 1}</small>}
        </button>)}
      </div>
      <div className="rack-controls">
        <label>Drum pad MIDI key<select disabled={busy} value={note} onChange={e => { setNote(Number(e.target.value)); setStatus(''); setError(''); }}>
          {Array.from({ length: 128 }, (_, n) => <option value={n} key={n}>{n} · {name(n)}</option>)}
        </select></label>
        <label>Sound for selected pad<select disabled={disabled} value={selected?.assetId ?? ''} onChange={e => {
          try { disarm(); commit(e.target.value ? { ...selected, note, assetId: e.target.value, gain: selected?.gain ?? 1 } : undefined); }
          catch (e) { fail(e); }
        }}>
          <option value="">Factory · {gmDrumName(note)}</option>
          {studio.assets.map(a => <option value={a.id} key={a.id}>{a.name}</option>)}
        </select></label>
        <button disabled={disabled || (!selected && pads.length >= MAX_DRUM_PADS)} onClick={() => file.current?.click()}>Load pad sample</button>
        <input ref={file} aria-label="Load drum pad sample file" type="file" hidden accept="audio/*,.wav,.flac,.mp3,.ogg,.m4a" onChange={e => {
          const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f);
        }} />
        {selected && <label>Pad level <output>{Math.round(selected.gain * 100)}%</output><input aria-label="Drum pad level" type="number" min={0} max={200} step={1}
          key={note + '/' + selected.gain} defaultValue={Math.round(selected.gain * 100)} disabled={disabled}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          onBlur={e => {
            const value = e.currentTarget.valueAsNumber;
            if (Number.isInteger(value) && value >= 0 && value <= 200) {
              if (value !== Math.round(selected.gain * 100)) try { commit({ ...selected, gain: value / 100 }); } catch (e) { fail(e); }
            } else { e.currentTarget.value = String(Math.round(selected.gain * 100)); setError('Enter a pad level from 0 to 200 percent.'); }
          }} /></label>}
        {selected && <>
          <PadParameter label="Pad pan (%)" value={Math.round((selected.pan ?? 0) * 100)} min={-100} max={100}
            disabled={disabled} onCommit={value => {
              try {
                commit({ ...selected, pan: value / 100 });
                if (value !== 0) reportLearnAction('drum-pad-panned');
              } catch (e) { fail(e); }
            }} />
          <label><input type="checkbox" checked={selected.filter?.enabled ?? false} disabled={disabled}
            onChange={e => { try { commit({ ...selected, filter: { ...filter, enabled: e.target.checked } }); } catch (e) { fail(e); } }} />
            Enable pad low-pass filter</label>
          {selected.filter?.enabled && <>
            <PadParameter label="Pad cutoff (Hz)" value={filter.cutoff} min={20} max={20000} disabled={disabled}
              onCommit={cutoff => {
                try {
                  commit({ ...selected, filter: { ...filter, cutoff } });
                  reportLearnAction('drum-pad-cutoff-edited');
                } catch (e) { fail(e); }
              }} />
            <PadParameter label="Pad resonance (dB)" value={filter.resonance} min={-3} max={18} step={0.1} disabled={disabled}
              onCommit={resonance => { try { commit({ ...selected, filter: { ...filter, resonance } }); } catch (e) { fail(e); } }} />
          </>}
          <label>Pad tuning<select aria-label="Pad tuning in semitones" value={selected.transpose ?? 0} disabled={disabled}
            onChange={e => { try { commit({ ...selected, transpose: Number(e.target.value) }); } catch (e) { fail(e); } }}>
            {Array.from({ length: 49 }, (_, i) => i - 24).map(n => <option value={n} key={n}>{n > 0 ? '+' : ''}{n} semitones</option>)}
          </select></label>
          <label>Choke group<select value={selected.choke ?? 'factory'} disabled={disabled}
            onChange={e => { try { commit({ ...selected, choke: e.target.value === 'factory' ? undefined : Number(e.target.value) }); } catch (e) { fail(e); } }}>
            <option value="factory">Factory behavior</option><option value={0}>Always ring out</option>
            {Array.from({ length: 8 }, (_, i) => i + 1).map(n => <option key={n} value={n}>Group {n}</option>)}
          </select></label>
        </>}
        <button type="button" onClick={() => player.stopSampleAudition()}>Stop pad sound</button>
        {midi && <button aria-pressed={armed} disabled={busy} onClick={() => void arm()}>{armed ? 'Disarm drum pad MIDI' : arming ? 'Cancel arming drum pads' : 'Arm drum pad MIDI'}</button>}
      </div>
      {selected && <p>Pan places this pad from −100% left to +100% right. Lower the cutoff to soften bright hits. Raise resonance to emphasize the tone near the cutoff.</p>}
      {selected && <fieldset className="drum-pad-devices" disabled={disabled}>
        <legend>MIDI {note} · Pad effects</legend>
        <p>Hits on this pad share these effects before the track mixer and sends. Choke stops the hit; echo and room tails can continue.</p>
        <p>{MAX_EFFECT_UNITS - drumRackEffectCount(pads)} of {MAX_EFFECT_UNITS} effect slots available across this drum rack. Nested racks and bypassed devices use slots.</p>
        {playing && <p>Stop Studio to edit pad effects.</p>}
        <ChannelStrip name={'Drum pad ' + note + ' · ' + track.name} value={selected.devices} sampleRate={player.sampleRate}
          change={devices => {
            try {
              disarm();
              const { devices: _old, ...pad } = selected;
              commit(devices ? { ...pad, devices } : pad);
              reportLearnAction('drum-pad-devices-edited');
            } catch (e) { fail(e); }
          }} />
      </fieldset>}
      <p>Tab to a pad and press Space or Enter. With a pad focused, keys 1–9 play the first nine pads. Armed MIDI plays the assigned and four factory keys at incoming velocity. Pads in the same choke group silence each other when struck.</p>
      <fieldset className="rack-sequence"><legend>MIDI {note} · first-bar steps</legend><div>
        {Array.from({ length: Math.min(16, Math.ceil((clip?.beats ?? 4) * 4)) }, (_, i) => <button key={i} aria-label={'Pad ' + note + ' step ' + (i + 1)}
          aria-pressed={hits.some(h => h.note === note && Math.abs(h.beat - i / 4) < 1e-7)} disabled={disabled} onClick={() => {
            try {
              const next = toggleStep(clip, note, i);
              change(parseStudio({ ...studio, tracks: studio.tracks.map(t => t.id === track.id ? { ...t, clips: { ...t.clips, [scene]: next } } : t) }));
              setError('');
            } catch(e) { fail(e); }
          }}>{i + 1}</button>)}
      </div></fieldset>
      <small>Up to 16 custom keys per track. Each file supports mono or stereo audio up to 15 seconds and 2 MiB. Projects share up to {ASSET_LIMIT} sources and about 3 MiB of original audio. Choosing Factory frees an unused sample. Studio Undo restores previous assignments.</small>
      {busy && <p role="status">Decoding pad sample…</p>}{status && <p role="status">{status}</p>}{error && <p role="alert">{error}</p>}
    </section>}
  </details>;
}
