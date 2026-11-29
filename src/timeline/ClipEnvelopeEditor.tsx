import { useRef, useState, type FormEvent, type PointerEvent } from 'react';
import {
  clipGainAt,
  editClipGainPoint,
  MAX_CLIP_GAIN_POINTS,
  preceding,
  type ClipGainPoint,
} from './clipEnvelope';
import { sourceAtBeat, type CompSection, type TimelineTake } from './model';
import './clip-envelope.css';

interface Props {
  section: CompSection;
  take: TimelineTake;
  duration: number;
  playing: boolean;
  commit: (edit: () => ClipGainPoint[], message: string) => boolean;
}
const number = (n: number) => Number(n.toFixed(6));
function suggestedSecond(points: ClipGainPoint[], start: number, end: number) {
  const visible = points.map((p) => p.second).filter((v) => v >= start && v <= end);
  if (visible[0] !== start) return start;
  if (visible.at(-1) !== end) return end;
  let from = start,
    to = start;
  for (let i = 1; i < visible.length; i++) {
    if (visible[i] - visible[i - 1] > to - from) [from, to] = [visible[i - 1], visible[i]];
  }
  return (from + to) / 2;
}

type PlotProps = {
  points: ClipGainPoint[];
  selected: number | 'new';
  start: number;
  end: number;
  playing: boolean;
  choose: (second: number) => void;
  save: (index: number | null, point: ClipGainPoint) => void;
};
type Gesture = {
  id: number;
  index: number | null;
  x: number;
  y: number;
  points: ClipGainPoint[];
};
function EnvelopePlot({ points, selected, start, end, playing, choose, save }: PlotProps) {
  const gesture = useRef<Gesture | null>(null);
  const [draft, setDraft] = useState<ClipGainPoint | null>(null);
  const edited = gesture.current?.index;
  const preview = draft
    ? [...points.filter((_, i) => i !== edited), draft].sort((a, b) => a.second - b.second)
    : points;
  const x = (second: number) => (end === start ? 6 : 6 + (988 * (second - start)) / (end - start));
  const y = (gain: number) => 70 - gain * 32;
  const visible = preview.filter((p) => p.second >= start && p.second <= end);
  let path = 'M 6 ' + y(clipGainAt(preview, start));
  let last = preview[preceding(preview, start, (p) => p.second)];
  for (const p of visible) {
    if (last?.curve === 'hold') path += ' H ' + x(p.second);
    path += ' L ' + x(p.second) + ' ' + y(p.gain);
    last = p;
  }
  path += ' L 994 ' + y(clipGainAt(preview, end));
  const coordinates = (
    e: PointerEvent<SVGSVGElement>,
    curve: ClipGainPoint['curve'],
  ): ClipGainPoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = ((1000 * (e.clientX - rect.left)) / rect.width - 6) / 988;
    return {
      second: Math.min(end, Math.max(start, number(start + frac * (end - start)))),
      gain: Math.min(
        2,
        Math.max(
          0,
          Math.round(((70 - (76 * (e.clientY - rect.top)) / rect.height) / 32) * 100) / 100,
        ),
      ),
      curve,
    };
  };
  const cancel = () => {
    gesture.current = null;
    setDraft(null);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    if (points !== g.points || playing) {
      cancel();
      return;
    }
    if (!draft && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 4) return;
    setDraft(coordinates(e, g.index === null ? 'linear' : points[g.index].curve));
  };
  return (
    <svg
      className="tl-volume-plot"
      viewBox="0 0 1000 76"
      preserveAspectRatio="none"
      aria-hidden="true"
      onPointerDown={(e) => {
        if (playing || end <= start || !e.isPrimary || e.button !== 0 || gesture.current) return;
        const rect = e.currentTarget.getBoundingClientRect();
        let distance = 15,
          index: number | null = null;
        points.forEach((p, i) => {
          if (p.second < start || p.second > end) return;
          const delta = Math.hypot(
            e.clientX - (rect.left + (x(p.second) * rect.width) / 1000),
            e.clientY - (rect.top + (y(p.gain) * rect.height) / 76),
          );
          if (delta < distance) {
            distance = delta;
            index = i;
          }
        });
        gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, index, points };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={(e) => {
        const g = gesture.current;
        if (g?.id !== e.pointerId) return;
        const moved = Math.hypot(e.clientX - g.x, e.clientY - g.y) >= 4;
        cancel();
        if (playing || points !== g.points) return;
        if (g.index !== null && !moved) {
          choose(points[g.index].second);
          return;
        }
        const point = coordinates(e, g.index === null ? 'linear' : points[g.index].curve);
        save(g.index, point);
      }}
      onPointerCancel={(e) => {
        if (gesture.current?.id === e.pointerId) cancel();
      }}
      onLostPointerCapture={(e) => {
        if (gesture.current?.id === e.pointerId) cancel();
      }}
    >
      <path className="tl-volume-unity" d="M 0 38 H 1000" />
      <path className="tl-volume-line" d={path} />
      {visible.map((p, i) => (
        <path
          key={i}
          className={p.second === selected ? 'tl-volume-handle current' : 'tl-volume-handle'}
          d={`M ${x(p.second)} ${y(p.gain)} h 0.001`}
        />
      ))}
    </svg>
  );
}

const EMPTY_POINTS: ClipGainPoint[] = [];
export function ClipEnvelopeEditor({ section, take, duration, playing, commit }: Props) {
  const [selected, select] = useState<number | 'new'>('new');
  const points = section.volumeEnvelope ?? EMPTY_POINTS;
  const index = selected === 'new' ? -1 : points.findIndex((p) => p.second === selected);
  const point = points[index];
  const start = sourceAtBeat(take, section.startBeat),
    end = sourceAtBeat(take, section.endBeat);
  const suggested = suggestedSecond(points, start, end);
  const apply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const second = Number(data.get('second'));
    const gain = Number(data.get('gain')) / 100;
    const curve = data.get('curve') === 'hold' ? 'hold' : 'linear';
    save(point ? index : null, { second, gain, curve });
  };
  function save(index: number | null, point: ClipGainPoint) {
    if (
      commit(
        () => editClipGainPoint(points, index, point, duration),
        index === null ? 'Clip volume point added.' : 'Clip volume point updated.',
      )
    )
      select(point.second);
  }
  return (
    <details className="tl-details tl-clip-volume">
      <summary>
        Clip volume envelope{' '}
        <small>{points.length === 1 ? '1 point' : points.length + ' points'}</small>
      </summary>
      <p>
        Tap the graph to add a point. Drag a point to change its time and level, or use the fields
        below. Start at 100% and add a quieter point to fade down. Linear ramps to the next point.
        Hold keeps the level steady until it gets there.
      </p>
      <div className="tl-envelope-caption">
        <span>
          Source {number(start)}–{number(end)} s
        </span>
        <span>0–200% volume</span>
      </div>
      <EnvelopePlot
        points={points}
        selected={selected}
        start={start}
        end={end}
        playing={playing}
        save={save}
        choose={select}
      />
      {playing && <p>Pause playback to draw on the envelope.</p>}
      <label>
        Volume point
        <select
          aria-label="Volume point"
          value={point ? point.second : 'new'}
          onChange={(e) => select(e.target.value === 'new' ? 'new' : Number(e.target.value))}
        >
          <option value="new">New point</option>
          {points.map((p, i) => (
            <option key={p.second} value={p.second}>
              {i + 1} · {number(p.second)} s · {number(p.gain * 100)}% · {p.curve}
            </option>
          ))}
        </select>
      </label>
      <form
        className="tl-form"
        key={point ? [point.second, point.gain, point.curve].join('/') : 'new/' + suggested}
        onSubmit={apply}
      >
        <label>
          Volume source seconds
          <input
            type="number"
            name="second"
            min={0}
            max={duration}
            step="any"
            required
            defaultValue={point?.second ?? suggested}
          />
        </label>
        <label>
          Clip volume (%)
          <input
            type="number"
            name="gain"
            min={0}
            max={200}
            step="any"
            required
            defaultValue={
              point ? number(point.gain * 100) : number(clipGainAt(points, suggested) * 100)
            }
          />
        </label>
        <label>
          Curve to next point
          <select name="curve" defaultValue={point?.curve ?? 'linear'}>
            <option value="linear">Linear</option>
            <option value="hold">Hold</option>
          </select>
        </label>
        <button type="submit" disabled={!point && points.length >= MAX_CLIP_GAIN_POINTS}>
          {point ? 'Apply volume point' : 'Add volume point'}
        </button>
        {point && (
          <button
            type="button"
            disabled={points.length >= MAX_CLIP_GAIN_POINTS}
            onClick={() => select('new')}
          >
            New volume point
          </button>
        )}
        {point && (
          <button
            type="button"
            onClick={() => {
              if (
                commit(
                  () => editClipGainPoint(points, index, null, duration),
                  'Clip volume point removed.',
                )
              )
                select('new');
            }}
          >
            Remove volume point
          </button>
        )}
      </form>
      {!!points.length && (
        <button
          type="button"
          onClick={() => {
            if (commit(() => [], 'Clip volume reset to 100%. Undo restores the curve.'))
              select('new');
          }}
        >
          Reset clip volume
        </button>
      )}
    </details>
  );
}
