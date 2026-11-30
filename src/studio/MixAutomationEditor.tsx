import { reportLearnAction } from '../learn/model';
import { isInsert, mixControls, mixTargets } from './mixTargets';
import { neutralChannel } from './channelSettings';
import { memo, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react';
import { arrangementEndBeat } from './conductor';
import {
  editMixPoint,
  writeMixGesture,
  mixBase,
  mixKey,
  mixRange,
  mixValueAt,
  MIX_LIMITS,
  type MixAddress,
  type MixPoint,
} from './mixAutomation';
import type { StudioPlayback } from './playback';
import type { StudioState } from './model';
import './mix-automation.css';

type Props = {
  studio: StudioState;
  player: StudioPlayback;
  playing: boolean;
  onChange: (s: StudioState) => void;
};
const NO_POINTS: MixPoint[] = [];
const W = 800,
  H = 180,
  PAD = 14;
const rounded = (x: number) => Math.round(x * 10000) / 10000;
function ReadHead({
  player,
  span,
  lo,
  hi,
  base,
  points,
}: {
  player: StudioPlayback;
  span: number;
  lo: number;
  hi: number;
  base: number;
  points: MixPoint[];
}) {
  const tick = useSyncExternalStore(player.subscribe, () => {
    const s = player.getSnapshot();
    return s.mode === 'arrangement' ? Math.floor(s.songBeat * 32) : -1;
  });
  if (tick < 0) return null;
  const beat = tick / 32,
    x = PAD + Math.min(1, beat / span) * (W - 2 * PAD);
  const y = PAD + ((hi - mixValueAt(points, beat, base)) / (hi - lo)) * (H - 2 * PAD);
  return (
    <g className="mix-readhead" aria-hidden="true">
      <line x1={x} x2={x} y1={PAD} y2={H - PAD} />
      <circle cx={x} cy={y} r="6" />
    </g>
  );
}
export const MixAutomationEditor = memo(function MixAutomationEditor({
  studio,
  player,
  playing,
  onChange,
}: Props) {
  const [open, setOpen] = useState(false);
  const first = studio.automation?.find((l) => l.target === 'masterGain')?.points[0];
  const [key, setKey] = useState('masterGain/'),
    [selected, setSelected] = useState<number | null>(first?.beat ?? null);
  const [beat, setBeat] = useState(String(first?.beat ?? 0)),
    [value, setValue] = useState(String(rounded(100 * (first?.value ?? studio.masterGain)))),
    [curve, setCurve] = useState<MixPoint['curve']>(first?.curve ?? 'linear');
  const [grid, setGrid] = useState(0.25),
    [error, setError] = useState(''),
    [drag, setDrag] = useState<MixPoint | null>(null);
  const [draw, setDraw] = useState(false);
  const [stroke, setStroke] = useState<MixPoint[]>([]);
  const trace = useRef<{ id: number; points: Map<number, MixPoint> } | null>(null);
  const gesture = useRef<{
      old: number | null;
      id: number;
      x: number;
      y: number;
      point: MixPoint;
      moved: boolean;
    } | null>(null),
    ownsPreview = useRef(false);
  const audition = useSyncExternalStore(
    player.rangeAudition.subscribe,
    player.rangeAudition.getSnapshot,
  );
  useEffect(
    () => () => {
      if (ownsPreview.current) player.rangeAudition.stop();
    },
    [player],
  );
  useEffect(() => {
    if (audition.mode === 'idle') ownsPreview.current = false;
  }, [audition.mode]);
  useEffect(() => {
    if (playing) {
      trace.current = null;
      gesture.current = null;
      setStroke([]);
      setDrag(null);
    }
  }, [playing]);
  const options: { address: MixAddress; label: string }[] = [
    ...mixTargets
      .filter((t) => mixControls[t].scope === 'global')
      .map((target) => ({ address: { target }, label: mixControls[target].label })),
    ...studio.tracks.flatMap((t) =>
      mixTargets
        .filter((key) => mixControls[key].scope === 'track')
        .map((target) => ({
          address: { target, trackId: t.id },
          label: t.name + ' · ' + mixControls[target].label,
        })),
    ),
  ];
  const address = (options.find((x) => mixKey(x.address) === key) ?? options[0]).address;
  const control = mixControls[address.target],
    factor = control.factor;
  const track = studio.tracks.find((t) => t.id === address.trackId);
  const compressor = ['threshold', 'ratio', 'attack', 'release', 'makeup'].includes(address.target);
  const bypass =
    track &&
    isInsert(address.target) &&
    (track.devices?.enabled === false || (compressor && !track.devices?.compressor));
  const points = studio.automation?.find((l) => mixKey(l) === mixKey(address))?.points ?? NO_POINTS,
    base = mixBase(studio, address);
  const selectedPoint = points.find((p) => p.beat === selected),
    [lo, hi] = mixRange(address.target);
  useEffect(() => {
    if (selected === null) return;
    const p = points.find((x) => x.beat === selected) ?? points[0];
    setSelected(p?.beat ?? null);
    setBeat(String(p?.beat ?? 0));
    setValue(String(Number((factor * (p?.value ?? base)).toPrecision(15))));
    setCurve(p?.curve ?? 'linear');
  }, [points, selected, base, factor]);
  const songEnd = arrangementEndBeat(studio),
    span = Math.max(1, songEnd || 8, points.at(-1)?.beat ?? 0);
  const ax = (b: number) => PAD + (b / span) * (W - 2 * PAD),
    ay = (n: number) => PAD + ((hi - n) / (hi - lo)) * (H - 2 * PAD);
  const preview = stroke.length
    ? [
        ...points.filter((p) => p.beat < stroke[0].beat || p.beat > stroke[stroke.length - 1].beat),
        ...stroke,
      ].sort((a, b) => a.beat - b.beat)
    : drag
      ? [...points.filter((p) => p.beat !== gesture.current?.old), drag].sort(
          (a, b) => a.beat - b.beat,
        )
      : points;
  let path = 'M ' + ax(0) + ' ' + ay(base);
  for (const [i, point] of preview.entries()) {
    const previous = preview[i - 1];
    if (previous?.curve === 'exponential') {
      for (let n = 1; n < 32; n++) {
        const t = previous.beat + ((point.beat - previous.beat) * n) / 32;
        path += ' L ' + ax(t) + ' ' + ay(mixValueAt([previous, point], t, base));
      }
      path += ' L ' + ax(point.beat) + ' ' + ay(point.incomingValue ?? point.value);
    } else if (previous?.curve === 'linear')
      path += ' L ' + ax(point.beat) + ' ' + ay(point.incomingValue ?? point.value);
    else path += ' H ' + ax(point.beat);
    path += ' V ' + ay(point.value);
  }
  path += ' H ' + ax(span);
  function show(p: MixPoint, id: number | null, unitFactor = factor) {
    setBeat(String(p.beat));
    setValue(String(Number((p.value * unitFactor).toPrecision(15))));
    setCurve(p.curve);
    setSelected(id);
    setError('');
  }
  function choose(k: string) {
    cancel();
    setKey(k);
    const addr = options.find((x) => mixKey(x.address) === k)!.address,
      lane = studio.automation?.find((l) => mixKey(l) === k);
    const p = lane?.points[0];
    show(
      p ?? { beat: 0, value: mixBase(studio, addr), curve: 'linear' },
      p?.beat ?? null,
      mixControls[addr.target].factor,
    );
  }
  function commit(original: number | null, p: MixPoint | null) {
    if (playing) return;
    try {
      const previous = points.find((point) => point.beat === original);
      const edited =
        p && previous?.incomingValue !== undefined
          ? { ...p, incomingValue: previous.incomingValue }
          : p;
      onChange(editMixPoint(studio, address, original, edited));
      if (edited) reportLearnAction('mixer-envelope-edited');
      show(p ?? { beat: 0, value: base, curve: 'linear' }, p?.beat ?? null);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function pointer(e: PointerEvent<SVGSVGElement>): MixPoint {
    const b = e.currentTarget.getBoundingClientRect();
    const x = Math.max(
      0,
      Math.min(1, (((e.clientX - b.left) / b.width) * W - PAD) / (W - 2 * PAD)),
    );
    const y = Math.max(
      0,
      Math.min(1, (((e.clientY - b.top) / b.height) * H - PAD) / (H - 2 * PAD)),
    );
    const t = x * span,
      beat = grid ? Math.min(span, Math.round(t / grid) * grid) : rounded(t);
    return { beat, value: rounded(hi - y * (hi - lo)), curve };
  }
  function down(e: PointerEvent<SVGSVGElement>) {
    if (playing || !e.isPrimary || e.button !== 0) return;
    if (draw) {
      const p = pointer(e);
      trace.current = { id: e.pointerId, points: new Map([[p.beat, p]]) };
      setStroke([p]);
      setError('');
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const b = e.currentTarget.getBoundingClientRect();
    const distance = (p: MixPoint) =>
      Math.hypot(
        b.left + (ax(p.beat) / W) * b.width - e.clientX,
        b.top + (ay(p.value) / H) * b.height - e.clientY,
      );
    let nearest: MixPoint | undefined,
      min = e.pointerType === 'touch' ? 24 : 15;
    for (const p of points) {
      const dist = distance(p);
      if (dist < min) {
        min = dist;
        nearest = p;
      }
    }
    const p = nearest ?? pointer(e);
    gesture.current = {
      old: nearest?.beat ?? null,
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      point: p,
      moved: false,
    };
    show(p, nearest?.beat ?? null);
    setDrag(p);
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function cancel() {
    trace.current = null;
    setStroke([]);
    gesture.current = null;
    setDrag(null);
  }
  const proposed = Number(beat),
    numeric = Number(value) / factor;
  const valid =
    beat.trim() !== '' &&
    value.trim() !== '' &&
    Number.isFinite(proposed) &&
    proposed >= 0 &&
    proposed <= MIX_LIMITS.beat &&
    Number.isFinite(numeric) &&
    numeric >= lo &&
    numeric <= hi;
  const previewing = ownsPreview.current && audition.mode !== 'idle';
  return (
    <details
      className="mix-auto"
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (!e.currentTarget.open && ownsPreview.current) player.rangeAudition.stop();
      }}
    >
      <summary>Arrangement mixer automation</summary>
      <p>
        Place or drag a point on the beat grid, or enter its exact values below. Each point controls
        the path to the next one. The last value holds until playback stops.
      </p>
      <div className="mix-auto-fields">
        <label>
          Mixer lane
          <select
            aria-label="Mixer automation lane"
            value={mixKey(address)}
            onChange={(e) => choose(e.target.value)}
          >
            {options.map((o) => (
              <option key={mixKey(o.address)} value={mixKey(o.address)}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Drawing grid
          <select
            aria-label="Mixer point snap"
            value={grid}
            onChange={(e) => setGrid(Number(e.target.value))}
          >
            <option value={0}>Free</option>
            <option value={0.25}>¼ beat</option>
            <option value={0.5}>½ beat</option>
            <option value={1}>1 beat</option>
          </select>
        </label>
      </div>
      {bypass && (
        <button
          disabled={playing}
          onClick={() =>
            onChange({
              ...studio,
              tracks: studio.tracks.map((t) =>
                t !== track
                  ? t
                  : {
                      ...t,
                      devices: {
                        ...(t.devices ?? neutralChannel),
                        enabled: true,
                        ...(compressor ? { compressor: true } : {}),
                      },
                    },
              ),
            })
          }
        >
          {compressor ? 'Enable compressor on ' : 'Enable channel strip on '}
          {track.name}
        </button>
      )}
      <label>
        <input
          type="checkbox"
          checked={draw}
          disabled={playing}
          onChange={(e) => {
            cancel();
            setDraw(e.target.checked);
          }}
        />{' '}
        Draw a continuous gesture
      </label>
      {draw && (
        <small>
          Drag across the graph to replace points inside your stroke. The drawing grid controls
          point spacing.
        </small>
      )}
      <svg
        role="img"
        aria-label="Mixer automation graph"
        viewBox={'0 0 ' + W + ' ' + H}
        preserveAspectRatio="none"
        onPointerDown={down}
        onPointerCancel={(e) => {
          if (gesture.current?.id === e.pointerId || trace.current?.id === e.pointerId) cancel();
        }}
        onLostPointerCapture={(e) => {
          if (
            e.target === e.currentTarget &&
            (gesture.current?.id === e.pointerId || trace.current?.id === e.pointerId)
          )
            cancel();
        }}
        onPointerMove={(e) => {
          const line = trace.current;
          if (line?.id === e.pointerId) {
            const p = pointer(e);
            if (line.points.size === MIX_LIMITS.points && !line.points.has(p.beat)) {
              const ordered = [...line.points.keys()].sort((a, b) => a - b);
              // Thin the interior of a long freehand stroke, retaining its endpoints.
              for (let i = 1; i < ordered.length - 1; i += 2) line.points.delete(ordered[i]);
            }
            line.points.set(p.beat, p);
            setStroke([...line.points.values()].sort((a, b) => a.beat - b.beat));
            return;
          }
          const g = gesture.current;
          if (
            !g ||
            g.id !== e.pointerId ||
            (Math.hypot(e.clientX - g.x, e.clientY - g.y) < 3 && !g.moved)
          )
            return;
          g.moved = true;
          g.point = { ...g.point, ...pointer(e), curve: g.point.curve };
          setDrag(g.point);
        }}
        onPointerUp={(e) => {
          const line = trace.current;
          if (line?.id === e.pointerId) {
            const take = [...line.points.values()];
            cancel();
            try {
              onChange(writeMixGesture(studio, address, take));
              reportLearnAction('mixer-envelope-edited');
              show(take[take.length - 1], take[take.length - 1].beat);
            } catch (err) {
              setError((err as Error).message);
            }
            return;
          }
          const g = gesture.current;
          if (!g || g.id !== e.pointerId) return;
          cancel();
          if (g.old === null || g.moved) commit(g.old, g.point);
        }}
      >
        {Array.from({ length: 9 }, (_, i) => (
          <line key={i} x1={ax((span * i) / 8)} x2={ax((span * i) / 8)} y1={PAD} y2={H - PAD} />
        ))}
        <path d={path} />
        {open && playing && (
          <ReadHead player={player} span={span} lo={lo} hi={hi} base={base} points={points} />
        )}
        {preview.map((p) => (
          <circle
            key={p.beat}
            cx={ax(p.beat)}
            cy={ay(p.value)}
            r={p.beat === selected || p === drag ? 7 : 5}
          />
        ))}
      </svg>
      <div className="mix-auto-scale">
        <span>Beat 0</span>
        <span>Beat {rounded(span)}</span>
      </div>
      <div className="mix-auto-fields">
        <label>
          Point
          <select
            aria-label="Mixer automation point"
            value={selectedPoint ? String(selectedPoint.beat) : 'new'}
            disabled={playing}
            onChange={(e) => {
              if (e.target.value === 'new') {
                const at = Math.min(MIX_LIMITS.beat, (points.at(-1)?.beat ?? -1) + 1);
                show({ beat: at, value: mixValueAt(points, at, base), curve: 'linear' }, null);
              } else {
                const p = points.find((x) => x.beat === Number(e.target.value))!;
                show(p, p.beat);
              }
            }}
          >
            <option value="new">New point</option>
            {points.map((p) => (
              <option value={String(p.beat)} key={p.beat}>
                Beat {rounded(p.beat)} · {rounded(p.value * factor)} {control.unit}
              </option>
            ))}
          </select>
        </label>
        <label>
          Beat
          <input
            type="number"
            aria-label="Mixer point beat"
            min={0}
            max={MIX_LIMITS.beat}
            step="any"
            value={beat}
            disabled={playing}
            onChange={(e) => setBeat(e.target.value)}
          />
        </label>
        <label>
          Value · {control.unit}
          <input
            type="number"
            aria-label={
              control.unit === '%'
                ? 'Mixer point value percent'
                : 'Mixer point value ' + control.unit
            }
            min={lo * factor}
            max={hi * factor}
            step="any"
            value={value}
            disabled={playing}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <label>
          To next point
          <select
            aria-label="Mixer point curve"
            value={curve}
            disabled={playing}
            onChange={(e) => setCurve(e.target.value as MixPoint['curve'])}
          >
            <option value="linear">Linear ramp</option>
            <option value="hold">Hold</option>
            <option value="exponential">Exponential ramp</option>
          </select>
        </label>
      </div>
      <div className="studio-actions">
        <button
          disabled={!valid || playing}
          onClick={() =>
            commit(selectedPoint?.beat ?? null, { beat: proposed, value: numeric, curve })
          }
        >
          {selectedPoint ? 'Update mixer point' : 'Add mixer point'}
        </button>
        <button
          disabled={!selectedPoint || playing}
          onClick={() => commit(selectedPoint!.beat, null)}
        >
          Remove mixer point
        </button>
        {previewing ? (
          <button onClick={() => player.rangeAudition.stop()}>Stop point audition</button>
        ) : (
          <button
            disabled={
              playing ||
              !Number.isFinite(proposed) ||
              proposed < 0 ||
              proposed >= songEnd ||
              audition.mode !== 'idle'
            }
            onClick={() => {
              setError('');
              ownsPreview.current = true;
              void player
                .auditionRange({ start: proposed, end: Math.min(songEnd, proposed + 4) })
                .catch((e) => {
                  ownsPreview.current = false;
                  setError((e as Error).message);
                });
            }}
          >
            Audition from beat
          </button>
        )}
      </div>
      <small>
        {address.target === 'pan'
          ? '−100% is left, 0% is center and +100% is right.'
          : address.target === 'crossfader'
            ? '0% selects side A and 100% selects B. Assign sides in Mixer.'
            : control.unit === '%'
              ? address.target === 'feedback'
                ? 'Echo feedback is limited to 82%.'
                : '100% is unity gain.'
              : 'Values use ' + control.unit + '.'}{' '}
        {playing
          ? 'Stop Studio to edit points.'
          : 'Audition repeats up to four beats of the rendered mix.'}
      </small>
      <p role="status">{error || (previewing ? audition.message : '')}</p>
    </details>
  );
});
