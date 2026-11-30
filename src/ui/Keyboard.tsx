import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyEvent,
  type PointerEvent,
} from 'react';
import {
  AudioWaveform,
  ChevronDown,
  ChevronUp,
  Fingerprint,
  Footprints,
  Grid2X2,
  KeyboardMusic,
  Piano,
  Waves,
} from 'lucide-react';
import type { KeyboardSettings, PerformanceEvent } from '../model';
import { chordBank, KeyGestures, NOTE_NAMES, strikeVelocity } from './keyGestures';
import { DEFAULT_KEYMAP, keycap, type ComputerKeymap } from '../model/keymap';
import { KeymapEditor } from './KeymapEditor';
import './controller.css';

const white = [0, 2, 4, 5, 7, 9, 11];
const pitchNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const SOURCE = 'keys';
type Props = {
  emit: (e: PerformanceEvent) => void;
  active: Set<number>;
  enabled: boolean;
  canType: boolean;
  release: (source: string) => void;
  notify: (s: string) => void;
  resetKey: number;
  settings: KeyboardSettings;
  onSettingsChange: (settings: KeyboardSettings) => void;
  bendRange?: number;
};
type Continuous = 'bend' | 'mod' | 'pressure';
const neutral = { bend: 0, mod: 0, pressure: 0, latch: false, momentary: false };
function noteLabel(note: number) {
  return pitchNames[note % 12] + (Math.floor(note / 12) - 1);
}
function typingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest('dialog,textarea,select,.cf-keymap-editor') || target.isContentEditable)
    return true;
  if (!(target instanceof HTMLInputElement)) return false;
  return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(target.type);
}
function depth(e: PointerEvent, surface: Element) {
  const r = surface.getBoundingClientRect();
  return (e.clientY - r.top) / Math.max(1, r.height);
}
function applyPressure(e: PointerEvent, pointer: { pressureCapable: boolean }): number | undefined {
  if (e.pointerType !== 'pen' && e.pointerType !== 'touch') return;
  // Pointer Events supplies 0.5 on devices that cannot measure force. A varying
  // non-default sample identifies an actual pressure stream for this contact.
  if (e.pressure > 0 && e.pressure !== 0.5) pointer.pressureCapable = true;
  if (pointer.pressureCapable) return Math.max(0, Math.min(1, e.pressure));
}

export function Keyboard({
  emit,
  active,
  enabled,
  canType,
  release,
  notify,
  resetKey,
  settings,
  onSettingsChange,
  bendRange = 2,
}: Props) {
  const { octave, padScale, padRoot, velocity, velocityMode, layout } = settings;
  const base = 48 + octave * 12;
  const [editKeys, setEditKeys] = useState(false);
  const keymap = settings.keymap ?? DEFAULT_KEYMAP;
  const changeKeymap = useCallback(
    (keymap: ComputerKeymap | undefined) => {
      const { keymap: _, ...other } = settings;
      onSettingsChange(keymap ? { ...other, keymap } : other);
    },
    [settings, onSettingsChange],
  );
  const noteNames = useMemo(
    () => Array.from({ length: 37 }, (_, i) => noteLabel(base + i)),
    [base],
  );
  const chords = useMemo(() => chordBank(base, padRoot, padScale), [base, padRoot, padScale]);
  const chordNames = useMemo(() => chords.map((c) => c.name), [chords]);
  const gestures = useMemo(() => new KeyGestures(emit), [emit]);
  const pointers = useRef(new Map<number, { pressureCapable: boolean }>());
  const bank = useRef<HTMLDivElement>(null);
  const tapReleases = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const clearTaps = useCallback(() => {
    for (const timer of tapReleases.current.values()) clearTimeout(timer);
    tapReleases.current.clear();
  }, []);
  const controls = useRef({ ...neutral });
  const [expression, showExpression] = useState({ ...neutral });
  const update = <K extends keyof KeyboardSettings>(key: K, value: KeyboardSettings[K]) => {
    onSettingsChange({ ...settings, [key]: value });
  };
  const available = useCallback(() => {
    if (enabled) return true;
    notify('Start audio to play the instrument.');
    return false;
  }, [enabled, notify]);
  const continuous = (which: Continuous, value: number) => {
    if (!enabled || value === controls.current[which]) return;
    controls.current[which] = value;
    emit({ source: SOURCE, type: which, value: which === 'bend' ? value : value / 127 });
    showExpression({ ...controls.current });
  };
  const pedal = useCallback(
    (kind: 'momentary' | 'latch', value: boolean) => {
      const c = controls.current;
      if (c[kind] === value || (value && !available())) return;
      const before = c.latch || c.momentary;
      c[kind] = value;
      const after = c.latch || c.momentary;
      if (before !== after) emit({ source: SOURCE, type: 'sustain', value: after ? 1 : 0 });
      showExpression({ ...c });
    },
    [available, emit],
  );
  const reset = useCallback(() => {
    clearTaps();
    gestures.stop();
    pointers.current.clear();
    release(SOURCE);
    controls.current = { ...neutral };
    showExpression({ ...neutral });
  }, [gestures, release, clearTaps]);

  useLayoutEffect(() => {
    // Routing changes can unmount the captured key or lose a physical keyup.
    // Reset one source so external MIDI and the transport keep their own notes.
    reset();
  }, [resetKey, enabled, canType, layout, base, padRoot, padScale, keymap, editKeys, reset]);
  useEffect(() => {
    function hidden() {
      if (document.hidden) reset();
    }
    window.addEventListener('blur', reset);
    window.addEventListener('pagehide', reset);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', reset);
      window.removeEventListener('pagehide', reset);
      document.removeEventListener('visibilitychange', hidden);
      clearTaps();
      gestures.stop();
      release(SOURCE);
    };
  }, [reset, gestures, release, clearTaps]);
  useLayoutEffect(() => {
    function down(e: KeyboardEvent) {
      if (
        !canType ||
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        typingTarget(e.target)
      )
        return;
      if (e.code === keymap.sustain) {
        e.preventDefault();
        pedal('momentary', true);
        return;
      }
      const idx = keymap.notes.indexOf(e.code);
      const pad = chords[keymap.pads.indexOf(e.code)];
      if (!pad && idx === -1) return;
      e.preventDefault();
      if (available()) gestures.start('kbd:' + e.code, pad?.notes ?? [base + idx], velocity);
    }
    function up(e: KeyboardEvent) {
      if (e.code === keymap.sustain) pedal('momentary', false);
      gestures.end('kbd:' + e.code);
    }
    window.addEventListener('keydown', down);
    // Physical keys can be released over a different control. Retire owned gestures before a focused widget consumes keyup.
    window.addEventListener('keyup', up, true);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up, true);
    };
  }, [available, base, canType, chords, gestures, pedal, velocity, keymap]);

  function noteButton(notes: number[], key: string) {
    const data = {
      onPointerDown(e: PointerEvent<HTMLButtonElement>) {
        if (e.button !== 0 || !available()) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = { pressureCapable: false };
        pointers.current.set(e.pointerId, p);
        const force = applyPressure(e, p);
        gestures.start(
          'ptr:' + e.pointerId,
          notes,
          strikeVelocity(settings, depth(e, e.currentTarget), force),
          Math.round((force ?? 0) * 127),
        );
      },
      onPointerMove(e: PointerEvent<HTMLButtonElement>) {
        const p = pointers.current.get(e.pointerId);
        if (!p || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const token = 'ptr:' + e.pointerId;
        const to = document
          .elementFromPoint(e.clientX, e.clientY)
          ?.closest<HTMLElement>('button[data-pitch],button[data-pad]');
        if (!to || !bank.current?.contains(to)) {
          gestures.end(token);
          return;
        }
        const next =
          to.dataset.pad === undefined
            ? [Number(to.dataset.pitch)]
            : chords[Number(to.dataset.pad)].notes;
        const force = applyPressure(e, p);
        gestures.start(
          token,
          next,
          strikeVelocity(settings, depth(e, to), force),
          Math.round((force ?? 0) * 127),
        );
      },
      onKeyDown(e: ReactKeyEvent<HTMLButtonElement>) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        if (!e.repeat && available()) gestures.start('access:' + key, notes, velocity);
      },
      onKeyUp(e: ReactKeyEvent<HTMLButtonElement>) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          gestures.end('access:' + key);
        }
      },
      onBlur() {
        gestures.end('access:' + key);
      },
    };
    function end(e: PointerEvent<HTMLButtonElement>) {
      pointers.current.delete(e.pointerId);
      gestures.end('ptr:' + e.pointerId);
    }
    return {
      ...data,
      onPointerUp: end,
      onPointerCancel: end,
      onLostPointerCapture: end,
      // Assistive switch devices can activate a button with only a synthetic click.
      // Native keyboard activation is handled above with preventDefault and retains its duration.
      onClick(e: React.MouseEvent<HTMLButtonElement>) {
        if (e.detail !== 0 || !available()) return;
        const token = 'tap:' + key;
        clearTimeout(tapReleases.current.get(token));
        gestures.end(token);
        gestures.start(token, notes, velocity);
        tapReleases.current.set(
          token,
          setTimeout(() => {
            gestures.end(token);
            tapReleases.current.delete(token);
          }, 180),
        );
      },
    };
  }
  const keys = Array.from({ length: 22 }, (_, i) => base + 12 * Math.floor(i / 7) + white[i % 7]);
  const channels = [
    {
      which: 'bend',
      name: 'Pitch bend',
      short: 'Pitch bend',
      display: (expression.bend > 0 ? '+' : '') + (expression.bend * bendRange).toFixed(2) + ' st',
      icon: AudioWaveform,
    },
    {
      which: 'mod',
      name: 'Modulation wheel',
      short: 'Modulation',
      display: String(expression.mod),
      icon: Waves,
    },
    {
      which: 'pressure',
      name: 'Channel pressure',
      short: 'Aftertouch',
      display: String(expression.pressure),
      icon: Fingerprint,
    },
  ] as const;
  const sustainState = expression.latch ? 'Latched' : expression.momentary ? 'Held' : 'Off';
  return (
    <section
      id="performance-keys"
      tabIndex={-1}
      className="rack keyboard-rack"
      aria-label="Performance keyboard"
    >
      <div className="rack-head">
        <h2>
          <Piano size={17} /> Performance keys
        </h2>
        <div className="keyboard-mode">
          <button
            className={layout === 'keys' ? 'chosen' : ''}
            aria-pressed={layout === 'keys'}
            onClick={() => update('layout', 'keys')}
          >
            <KeyboardMusic size={14} />
            Keys
          </button>
          <button
            className={layout === 'pads' ? 'chosen' : ''}
            aria-pressed={layout === 'pads'}
            onClick={() => update('layout', 'pads')}
          >
            <Grid2X2 size={13} />
            Pads
          </button>
        </div>
        <button
          type="button"
          className="cf-keymap-toggle"
          aria-expanded={editKeys}
          onClick={() => setEditKeys(!editKeys)}
        >
          Key assignments
        </button>
        <div className="octave">
          <span>OCTAVE</span>
          <button
            aria-label="Octave down"
            disabled={octave <= -3}
            onClick={() => update('octave', octave - 1)}
          >
            <ChevronDown size={14} />
          </button>
          <b>
            {octave > 0 ? '+' : ''}
            {octave}
          </b>
          <button
            aria-label="Octave up"
            disabled={octave >= 3}
            onClick={() => update('octave', octave + 1)}
          >
            <ChevronUp size={14} />
          </button>
        </div>
      </div>
      {editKeys && (
        <KeymapEditor
          map={keymap}
          customized={!!settings.keymap}
          notes={noteNames}
          chords={chordNames}
          canType={canType}
          change={changeKeymap}
        />
      )}
      <div className="cf-expression" role="group" aria-label="Virtual expression controls">
        <div className="cf-express-unit cf-velocity">
          <label htmlFor="virtual-velocity">
            <span>Velocity</span>
            <output>{velocity}</output>
          </label>
          <input
            id="virtual-velocity"
            type="range"
            min="1"
            max="127"
            step="1"
            aria-label="Attack velocity"
            value={velocity}
            onChange={(e) => update('velocity', +e.target.value)}
          />
          <select
            aria-label="Velocity mode"
            value={velocityMode}
            onChange={(e) =>
              update('velocityMode', e.target.value as KeyboardSettings['velocityMode'])
            }
            title="Expressive scales pointer strikes by touch pressure or position on the key. Computer keys always use the displayed velocity."
          >
            <option value="expressive">Expressive</option>
            <option value="fixed">Fixed</option>
          </select>
        </div>
        {channels.map(({ which, name, short, display, icon: Icon }) => (
          <div className={'cf-express-unit cf-' + which} key={which}>
            <label htmlFor={'virtual-' + which}>
              <span>
                <Icon size={12} aria-hidden="true" />
                {short}
              </span>
              <output>{display}</output>
            </label>
            <input
              id={'virtual-' + which}
              aria-label={name}
              aria-valuetext={display}
              disabled={!enabled}
              type="range"
              min={which === 'bend' ? -1 : 0}
              max={which === 'bend' ? 1 : 127}
              step={which === 'bend' ? 0.005 : 1}
              value={expression[which]}
              title={
                which === 'bend'
                  ? 'Returns to center on release.'
                  : which === 'pressure'
                    ? 'Channel aftertouch on all virtual notes.'
                    : 'Modulation wheel for virtual notes.'
              }
              onChange={(e) => continuous(which, +e.target.value)}
              onPointerUp={() => which === 'bend' && continuous(which, 0)}
              onPointerCancel={() => which === 'bend' && continuous(which, 0)}
              onLostPointerCapture={() => which === 'bend' && continuous(which, 0)}
              onKeyUp={(e) => {
                if (
                  which === 'bend' &&
                  [
                    'ArrowLeft',
                    'ArrowRight',
                    'ArrowUp',
                    'ArrowDown',
                    'Home',
                    'End',
                    'PageUp',
                    'PageDown',
                  ].includes(e.key)
                )
                  continuous(which, 0);
              }}
              onBlur={() => which === 'bend' && continuous(which, 0)}
            />
          </div>
        ))}
        <div className="cf-express-unit cf-pedal">
          <button
            aria-label="Sustain latch"
            aria-pressed={expression.latch}
            disabled={!enabled}
            title={
              keymap.sustain
                ? 'Click to latch. Hold ' +
                  keycap(keymap.sustain, keymap) +
                  ' for momentary sustain.'
                : 'Click to latch the sustain pedal.'
            }
            className={sustainState === 'Off' ? '' : 'engaged'}
            onClick={() => pedal('latch', !controls.current.latch)}
          >
            <Footprints size={14} />
            <span>Sustain</span>
            <output aria-label="Sustain pedal state">{sustainState}</output>
          </button>
          <small>
            {keymap.sustain ? (
              <>
                Hold <kbd>{keycap(keymap.sustain, keymap)}</kbd> for pedal
              </>
            ) : (
              'Momentary key unassigned'
            )}
          </small>
        </div>
      </div>
      {layout === 'pads' && (
        <div className="cf-padbar">
          <label>
            Root
            <select
              aria-label="Pad root"
              value={padRoot}
              onChange={(e) => update('padRoot', +e.target.value)}
            >
              {NOTE_NAMES.map((n, i) => (
                <option key={n} value={i}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label>
            Voicing
            <select
              aria-label="Pad scale"
              value={padScale}
              onChange={(e) => update('padScale', e.target.value as KeyboardSettings['padScale'])}
            >
              <option value="major">Major</option>
              <option value="minor">Minor</option>
            </select>
          </label>
          <span>Play the keys shown on the pads</span>
        </div>
      )}
      <div className="keyboard-body" ref={bank}>
        {layout === 'pads' ? (
          <div className="pads cf-chord-pads">
            {chords.map((c, i) => (
              <button
                key={i}
                data-pad={i}
                aria-label={'Pad ' + (i + 1) + ', ' + c.name}
                className={c.notes.every((n) => active.has(n)) ? 'lit' : ''}
                {...noteButton(c.notes, 'pad' + i)}
                title={[
                  keycap(keymap.pads[i], keymap) || 'Unassigned',
                  ...c.notes.map(noteLabel),
                ].join(' · ')}
              >
                <span className="cf-pad-index">{keycap(keymap.pads[i], keymap) || '—'}</span>
                <b>{c.name}</b>
                <small>{c.degree}</small>
              </button>
            ))}
          </div>
        ) : (
          <div className="piano">
            {keys.map((note, i) => (
              <div className="keyspace" key={note}>
                <button
                  data-pitch={note}
                  aria-label={'Play ' + noteLabel(note)}
                  className={'white-key ' + (active.has(note) ? 'lit' : '')}
                  {...noteButton([note], String(note))}
                >
                  {note % 12 === 0 && <b>{noteLabel(note)}</b>}
                  <small>{keycap(keymap.notes[note - base], keymap)}</small>
                </button>
                {i < keys.length - 1 && keys[i + 1] - note === 2 && (
                  <button
                    data-pitch={note + 1}
                    aria-label={'Play ' + noteLabel(note + 1)}
                    className={'black-key ' + (active.has(note + 1) ? 'lit' : '')}
                    {...noteButton([note + 1], String(note + 1))}
                  >
                    <small>{keycap(keymap.notes[note + 1 - base], keymap)}</small>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
