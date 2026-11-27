import { useRef, type CSSProperties, type PointerEvent } from 'react';
import { Cable, Settings2, Volume2 } from 'lucide-react';
import { CONTROL_LABELS, MACROS, type ControlTarget, type Macro, type Patch } from '../model';
const colors = ['#f49d68', '#9e99f8', '#74cce8', '#c6e880'];
function Knob({
  id,
  patch,
  onControl,
  initial,
}: {
  id: Macro;
  patch: Patch;
  onControl: (t: ControlTarget, v: number) => void;
  initial: number;
}) {
  const drag = useRef<{ y: number; v: number } | null>(null),
    n = patch[id],
    display = Math.round(n * 100);
  function begin(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, v: n };
  }
  return (
    <div
      className="macro"
      style={
        {
          '--knob': colors[MACROS.indexOf(id)],
          '--turn': n * 270 - 135 + 'deg',
          '--sweep': n * 270 + 'deg',
        } as CSSProperties
      }
    >
      <div
        className="knob-scale"
        role="slider"
        tabIndex={0}
        aria-label={CONTROL_LABELS[id]}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={display}
        aria-valuetext={display + ' percent, ' + CONTROL_LABELS[patch.mappings[id].target]}
        title="Drag vertically. Hold Shift for fine adjustment. Double-click or press Home to reset."
        onPointerDown={begin}
        onPointerMove={(e) => {
          if (!drag.current) return;
          onControl(
            id,
            Math.min(
              1,
              Math.max(0, drag.current.v + (drag.current.y - e.clientY) / (e.shiftKey ? 900 : 155)),
            ),
          );
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onDoubleClick={() => onControl(id, initial)}
        onKeyDown={(e) => {
          const d = e.shiftKey ? 0.001 : 0.01;
          const k: Record<string, number> = {
            ArrowUp: n + d,
            ArrowRight: n + d,
            ArrowDown: n - d,
            ArrowLeft: n - d,
            PageUp: n + 0.1,
            PageDown: n - 0.1,
            Home: initial,
            End: 1,
          };
          if (e.key in k) {
            e.preventDefault();
            onControl(id, Math.max(0, Math.min(1, k[e.key])));
          }
        }}
      >
        <div className="knob-track" />
        <div className="knob-cap">
          <i />
        </div>
      </div>
      <div className="macro-name">
        <strong>{CONTROL_LABELS[id]}</strong>
        <b>
          {display}
          <small>%</small>
        </b>
      </div>
      <div className="macro-target">{CONTROL_LABELS[patch.mappings[id].target]}</div>
    </div>
  );
}
export function Macros({
  patch,
  defaults,
  onControl,
  onMap,
  peak,
  volume,
}: {
  patch: Patch;
  defaults: Patch;
  onControl: (t: ControlTarget, v: number) => void;
  onMap: () => void;
  peak: number;
  volume: number;
}) {
  return (
    <section className="rack macro-rack">
      <div className="rack-head">
        <h2>
          <Settings2 size={16} /> Macro controls
        </h2>
        <button
          title="Edit macro assignments"
          aria-label="Edit macro assignments"
          className="icon map-icon"
          onClick={onMap}
        >
          <Cable size={16} />
        </button>
      </div>
      <div className="macro-grid">
        {MACROS.map((id) => (
          <Knob key={id} id={id} patch={patch} onControl={onControl} initial={defaults[id]} />
        ))}
      </div>
      <div className="master">
        <label htmlFor="master-volume">
          <Volume2 size={15} />
          <strong>Synth level</strong>
        </label>
        <input
          id="master-volume"
          type="range"
          min="0"
          max="1"
          step=".005"
          value={volume}
          onChange={(e) => onControl('volume', +e.target.value)}
        />
        <b>{Math.round(volume * 100)}%</b>
      </div>
      <div
        className="out-level"
        role="meter"
        aria-label="Output peak"
        aria-valuenow={Math.round(Math.min(1, peak) * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          style={{
            width: (peak > 0 ? Math.min(100, Math.max(0, 100 + 33 * Math.log10(peak))) : 0) + '%',
          }}
        />
      </div>
    </section>
  );
}
