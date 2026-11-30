import { useEffect, useRef, useState } from 'react';
import type { MidiManager } from '../midi/manager';
import type { StudioPlayback } from './playback';
import type { SampleClip, StudioAsset } from './model';
import { equalSlices, makeSliceKit, sliceBounds, transientSlices } from './sampleSlices';
import './slice-pads.css';

interface Props {
  clip: SampleClip;
  asset: StudioAsset;
  trackId: string;
  playback: StudioPlayback;
  midi?: MidiManager;
  change: (next: SampleClip) => void;
}
export function SlicePads({ clip, asset, trackId, playback, midi, change }: Props) {
  const kit = clip.slices;
  const [count, setCount] = useState(4),
    [picked, setPicked] = useState(0),
    [velocity, setVelocity] = useState(104);
  const [message, setMessage] = useState(''),
    [pending, setPending] = useState(false),
    [armed, setArmed] = useState(false);
  const armRequest = useRef(0);
  const [arming, setArming] = useState(false);
  const cancel = useRef(0),
    current = useRef(clip);
  current.current = clip;
  const safePad = Math.min(picked, (kit?.starts.length ?? 1) - 1);
  const trigger = useRef((_: number, __: number, _hardware?: boolean) => {});
  trigger.current = (pad, level, hardware = false) => {
    setPicked(pad);
    const token = cancel.current;
    void playback.auditionSamplePad(trackId, clip, asset, pad, level, hardware).catch((e) => {
      if (cancel.current === token)
        setMessage(e instanceof Error ? e.message : 'Could not play slice.');
    });
  };
  useEffect(() => {
    const blur = () => {
      armRequest.current++;
      setArming(false);
      playback.stopSampleAudition();
      setArmed(false);
    };
    const hidden = () => {
      if (document.hidden) blur();
    };
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      cancel.current++;
      armRequest.current++;
      playback.stopSampleAudition();
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [playback]);
  useEffect(() => {
    if (!armed || !midi || !kit) return;
    return midi.routeSamplePads(
      (note, v) => {
        const pad = note - 36;
        if (pad < 0 || pad >= kit.starts.length) return false;
        trigger.current(pad, v, true);
        return true;
      },
      () => playback.stopSampleAudition(),
    );
  }, [armed, midi, playback, kit?.starts.length]);
  async function toggleMidi() {
    const request = ++armRequest.current;
    if (arming || armed) {
      setArming(false);
      setArmed(false);
      return;
    }
    setArming(true);
    setMessage('');
    try {
      await playback.prepareSamplePads(asset, clip, () => armRequest.current === request && current.current === clip);
      if (armRequest.current === request && current.current.slices) setArmed(true);
    } catch (e) {
      if (armRequest.current === request)
        setMessage(e instanceof Error ? e.message : 'Could not arm MIDI pads.');
    } finally {
      if (armRequest.current === request) setArming(false);
    }
  }
  function allowReplace() {
    return (
      !kit ||
      window.confirm('Replace the existing slices and their pattern? Studio Undo restores them.')
    );
  }
  async function split(transient: boolean) {
    if (!allowReplace()) return;
    const token = ++cancel.current;
    setPending(true);
    setMessage('');
    playback.stopSampleAudition();
    try {
      let starts = equalSlices(count);
      if (transient) {
        const { peaks, duration } = await playback.samplePeaks(asset, 512);
        if (token !== cancel.current || current.current !== clip) return;
        const from = clip.trimStart ?? 0,
          to = clip.trimEnd ?? 1;
        const begin = Math.floor(from * peaks.length),
          end = Math.ceil(to * peaks.length);
        const detected = transientSlices(peaks.slice(begin, end), duration * (to - from), count);
        if (detected.length < 2) {
          setMessage('Only one attack found. Choose Equal slices or trim to a rhythmic passage.');
          return;
        }
        starts = detected;
      }
      if (token !== cancel.current || current.current !== clip) return;
      change({ ...clip, slices: makeSliceKit(starts) });
      setPicked(0);
      setMessage(starts.length + ' pads ready. The starter pattern plays them in order.');
    } catch (e) {
      if (token === cancel.current)
        setMessage(e instanceof Error ? e.message : 'Could not slice the sample.');
    } finally {
      if (token === cancel.current) setPending(false);
    }
  }
  function editStep(i: number) {
    if (!kit) return;
    const steps = kit.steps.map((hit, j) =>
      j !== i
        ? hit
        : hit?.pad === safePad && hit.velocity === velocity
          ? null
          : { pad: safePad, velocity },
    );
    change({ ...clip, slices: { ...kit, steps } });
  }
  function extract() {
    if (
      !kit ||
      !window.confirm('Use only the selected slice in this clip? Studio Undo restores the kit.')
    )
      return;
    const [trimStart, trimEnd] = sliceBounds(clip, kit, safePad);
    const { slices: _, ...oneShot } = clip;
    playback.stopSampleAudition();
    setArmed(false);
    setMessage('Selected slice is now the one-shot clip.');
    change({ ...oneShot, trimStart, trimEnd });
  }
  return (
    <section className="slice-kit" aria-label="Sample slice instrument">
      <h4>Slice instrument</h4>
      <p>Cut the trimmed sample into pads. Sequence one bar on the 16-step grid.</p>
      <div className="slice-tools">
        <label>
          Maximum pads
          <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {[2, 3, 4, 5, 6, 7, 8].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <button disabled={pending} onClick={() => void split(true)}>
          Find transients
        </button>
        <button disabled={pending} onClick={() => void split(false)}>
          Equal slices
        </button>
        {pending && (
          <button
            onClick={() => {
              cancel.current++;
              setPending(false);
              setMessage('Slicing cancelled.');
            }}
          >
            Cancel slicing
          </button>
        )}
      </div>
      {kit && (
        <>
          <p>
            Play a pad to select it. While a pad has focus, digits 1–{kit.starts.length} play the
            kit.
          </p>
          <div
            className="slice-pad-bank"
            onKeyDown={(e) => {
              if (
                !/^Digit[1-8]$/.test(e.code) ||
                e.altKey ||
                e.ctrlKey ||
                e.metaKey ||
                e.nativeEvent.isComposing
              )
                return;
              const next = Number(e.code.slice(-1)) - 1;
              if (next >= kit.starts.length) return;
              e.preventDefault();
              if (!e.repeat) trigger.current(next, velocity / 127);
            }}
          >
            {kit.starts.map((lo, i) => (
              <button
                key={i}
                aria-label={'Play slice pad ' + (i + 1)}
                aria-pressed={i === safePad}
                onPointerDown={(e) => {
                  if (e.button === 0) trigger.current(i, velocity / 127);
                }}
                onClick={(e) => {
                  if (e.detail === 0) trigger.current(i, velocity / 127);
                }}
              >
                <b>{String(i + 1).padStart(2, '0')}</b>
                <small>
                  {Math.round(lo * 100)}–{Math.round((kit.starts[i + 1] ?? 1) * 100)}%
                </small>
              </button>
            ))}
          </div>
          <div className="slice-tools">
            <label>
              Slice velocity{' '}
              <input
                type="range"
                min="1"
                max="127"
                value={velocity}
                onChange={(e) => setVelocity(Number(e.target.value))}
              />
              <output>{velocity}</output>
            </label>
            {safePad > 0 && (
              <label>
                Pad start (% of trim)
                <input
                  type="number"
                  aria-label="Selected pad start (%)"
                  step=".1"
                  key={safePad + '-' + kit.starts[safePad]}
                  defaultValue={+(kit.starts[safePad] * 100).toFixed(3)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                  }}
                  onBlur={(e) => {
                    const v = Number(e.currentTarget.value) / 100;
                    const lo = kit.starts[safePad - 1],
                      hi = kit.starts[safePad + 1] ?? 1;
                    if (!e.currentTarget.value || !Number.isFinite(v) || v <= lo || v >= hi) {
                      e.currentTarget.value = String(kit.starts[safePad] * 100);
                      setMessage('Keep the boundary between its adjacent pads.');
                      return;
                    }
                    if (Math.abs(kit.starts[safePad] - v) < 0.00001) return;
                    const starts = kit.starts.map((old, i) => (i === safePad ? v : old));
                    change({ ...clip, slices: { ...kit, starts } });
                  }}
                />
              </label>
            )}
            <button onClick={() => playback.stopSampleAudition()}>Stop pad sound</button>
            {midi && (
              <button aria-pressed={armed} onClick={() => void toggleMidi()}>
                {arming
                  ? 'Cancel arming MIDI pads'
                  : armed
                    ? 'Disarm MIDI slice pads'
                    : 'Arm MIDI slice pads'}
              </button>
            )}
          </div>
          {midi && (
            <small>
              MIDI notes 36–{35 + kit.starts.length} play slices while armed. Open Connect MIDI to
              choose an input.
            </small>
          )}
          <h5>Slice pattern</h5>
          <p>
            Pad {safePad + 1} · choose a step to place it. Choose the same step again to clear it.
          </p>
          <div className="slice-step-grid">
            {kit.steps.map((hit, i) => (
              <button
                key={i}
                aria-label={
                  'Slice step ' +
                  (i + 1) +
                  (hit ? ', pad ' + (hit.pad + 1) + ', velocity ' + hit.velocity : ', empty')
                }
                aria-pressed={!!hit}
                onClick={() => editStep(i)}
              >
                <small>{i + 1}</small>
                <b>{hit ? hit.pad + 1 : '–'}</b>
              </button>
            ))}
          </div>
          <div className="slice-tools">
            <button onClick={extract}>Use selected pad as one-shot</button>
            <button
              onClick={() => {
                if (
                  !window.confirm('Restore the whole trimmed sample and remove this slice pattern?')
                )
                  return;
                const { slices: _, ...plain } = clip;
                playback.stopSampleAudition();
                setArmed(false);
                change(plain);
              }}
            >
              Restore one-shot playback
            </button>
          </div>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
