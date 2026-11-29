import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { draggedPitch } from './pitchRowLayout';
import {
  bounded,
  MIN_LENGTH,
  noteName,
  snapped,
  type EditorNote,
  type NoteValues,
  type Point,
} from './sequence';

const LEFT = 43,
  TOP = 19;
type Values = { beat: number; value: number };
type GridProps = {
  beats: number;
  tail: boolean;
  viewStart: number;
  viewSpan: number;
  pitchRows: number[];
  outsideScale: Set<number>;
  chromaticRows: boolean;
  grid: number;
  disabled: boolean;
  notes: EditorNote[];
  points: Point[];
  mode: 'notes' | 'automation';
  bipolar: boolean;
  pedal: boolean;
  noteKey: string;
  marked: Set<string>;
  previewNotes: Map<string, NoteValues> | null;
  pointIndex: number;
  selectNote: (n: EditorNote, additive: boolean) => void;
  selectPoint: (p: Point) => void;
  changeNote: (n: EditorNote, values: NoteValues) => void;
  addNote: (beat: number, pitch: number) => void;
  changePoint: (p: Point | null, values: Values) => void;
};
type Gesture = {
  pointerId: number;
  x: number;
  y: number;
  note?: EditorNote;
  point?: Point;
  resize: boolean;
  hasMoved: boolean;
  preview?: NoteValues | Values;
};
const xFor = (beat: number, width: number, span: number) => LEFT + (beat / span) * (width - LEFT);
export function EditGrid(p: GridProps) {
  const canvas = useRef<HTMLCanvasElement>(null),
    gesture = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<Gesture | null>(null);
  const rows = p.pitchRows.length;
  const span = p.viewSpan,
    start = p.viewStart,
    end = start + span,
    min = p.bipolar ? -1 : 0;
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    function draw() {
      if (!c) return;
      const w = c.clientWidth,
        h = c.clientHeight,
        d = Math.min(2, window.devicePixelRatio || 1);
      if (!w || !h) return;
      c.width = Math.round(w * d);
      c.height = Math.round(h * d);
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.scale(d, d);
      ctx.fillStyle = '#10131b';
      ctx.fillRect(0, 0, w, h);
      ctx.font = '10px ui-monospace, monospace';
      ctx.textBaseline = 'middle';
      const rowHeight = (h - TOP) / rows;
      const rowPositions = new Map(p.pitchRows.map((pitch, index) =>
        [pitch, TOP + (rows - 1 - index) * rowHeight],
      ));
      if (p.mode === 'notes') {
        for (const [k, y] of rowPositions) {
          const black = [1, 3, 6, 8, 10].includes(k % 12);
          ctx.fillStyle = black ? '#171923' : '#1d202b';
          ctx.fillRect(LEFT, y, w - LEFT, rowHeight - 1);
          ctx.fillStyle = k % 12 === 0 ? '#f0daff' : '#a8aaba';
          ctx.fillText(noteName(k) + (p.outsideScale.has(k) ? '*' : ''), 5, y + rowHeight / 2);
        }
      } else {
        for (let level = 0; level <= 4; level++) {
          const y = TOP + ((h - TOP - 1) * level) / 4;
          ctx.fillStyle = '#343744';
          ctx.fillRect(LEFT, y, w - LEFT, 1);
          ctx.fillStyle = '#a8aaba';
          ctx.fillText(
            String(+(1 - (level / 4) * (1 - min)).toFixed(2)),
            5,
            bounded(y, TOP + 3, h - 5),
          );
        }
      }
      const sub = ((w - LEFT) * p.grid) / span >= 9 && p.grid ? p.grid : 1;
      for (let b = Math.ceil(start / sub) * sub; b < end; b += sub) {
        const x = xFor(b - start, w, span);
        ctx.fillStyle = b % 4 === 0 ? '#606076' : b % 1 === 0 ? '#3b3e4f' : '#2b2d3b';
        ctx.fillRect(x, TOP, 1, h - TOP);
        if (b % 4 === 0) {
          ctx.fillStyle = '#c9c7d8';
          ctx.fillText(String(1 + b / 4).padStart(2, '0'), x + 3, 9);
        }
      }
      if (p.tail) {
        const x = Math.max(LEFT, xFor(p.beats - start, w, span));
        ctx.fillStyle = '#6a54731c';
        ctx.fillRect(x, TOP, w - x, h - TOP);
        ctx.fillStyle = '#cb9cf1';
        ctx.fillRect(x, 0, 2, h);
        ctx.fillText('TAIL', x + 4, 9);
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(LEFT, TOP, w - LEFT, h - TOP);
      ctx.clip();
      if (p.mode === 'notes') {
        const paint = (n: NoteValues, active: boolean, marked = false) => {
          if (
            !rowPositions.has(n.pitch) ||
            n.start >= end ||
            n.start + n.length < start
          )
            return;
          const x = xFor(n.start - start, w, span),
            y = rowPositions.get(n.pitch)! + 1,
            width = Math.max(5, (n.length / span) * (w - LEFT));
          ctx.globalAlpha = active ? 1 : 0.55 + 0.4 * n.velocity;
          ctx.fillStyle = active ? '#c9a5ff' : marked ? '#ae8be2' : '#72d6c1';
          ctx.fillRect(x, y, width, rowHeight - 2);
          if(n.variation && n.variation.chance<100){
            ctx.setLineDash([2,2]);
            ctx.strokeStyle = '#213133';
            ctx.beginPath();
            ctx.moveTo(x + 1, y + 1.5);
            ctx.lineTo(x + width - 1, y + 1.5);
            ctx.stroke();
            ctx.setLineDash([]);
          }
          if (marked) {
            ctx.fillStyle = '#e6d5ff';
            ctx.fillRect(x, y, Math.min(3, width), rowHeight - 2);
          }
          if (active) {
            ctx.fillStyle = '#fff';
            ctx.fillRect(x + width - 2, y, 2, rowHeight - 2);
          }
        };
        for (const n of p.notes) if (n.key !== p.noteKey) paint(n, false, p.marked.has(n.key));
        const selected = p.notes.find((n) => n.key === p.noteKey);
        if (selected)
          paint(
            preview?.note && preview.preview ? (preview.preview as NoteValues) : selected,
            true,
          );
        if (p.previewNotes?.size) {
          ctx.globalAlpha = 1;
          ctx.strokeStyle = '#ffe8b5';
          ctx.fillStyle = '#ffe8b5';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([3, 2]);
          for (const n of p.previewNotes.values()) {
            if (
              !rowPositions.has(n.pitch) ||
              n.start >= end ||
              n.start + n.length < start
            )
              continue;
            const x = xFor(n.start - start, w, span) + 1,
              y = rowPositions.get(n.pitch)! + 2,
              width = Math.max(4, (n.length / span) * (w - LEFT) - 2);
            ctx.strokeRect(x, y, width, rowHeight - 4);
            ctx.fillRect(x + 1, y + rowHeight - 7, Math.max(1, (width - 2) * n.velocity), 2);
          }
          ctx.setLineDash([]);
        }
      } else {
        const y = (v: number) => TOP + 4 + ((1 - v) / (1 - min)) * (h - TOP - 8);
        ctx.strokeStyle = '#558e8b';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        let lastY: number | undefined;
        for (const point of p.points) {
          const cur =
            preview?.point?.index === point.index && preview.preview
              ? (preview.preview as Values)
              : point;
          const x = xFor(cur.beat - start, w, span),
            yy = y(cur.value);
          if (lastY === undefined) ctx.moveTo(x, yy);
          else {
            ctx.lineTo(x, lastY);
            ctx.lineTo(x, yy);
          }
          lastY = yy;
        }
        if (lastY !== undefined) ctx.lineTo(w, lastY);
        ctx.stroke();
        for (const point of p.points) {
          const cur =
            preview?.point?.index === point.index && preview.preview
              ? (preview.preview as Values)
              : point;
          ctx.fillStyle = point.index === p.pointIndex ? '#dfbaff' : '#78dcc9';
          ctx.beginPath();
          ctx.arc(
            xFor(cur.beat - start, w, span),
            y(cur.value),
            point.index === p.pointIndex ? 5 : 3.5,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [
    p.mode,
    p.grid,
    p.pitchRows,
    p.outsideScale,
    rows,
    p.tail,
    p.beats,
    p.noteKey,
    p.marked,
    p.previewNotes,
    p.notes,
    p.pointIndex,
    p.points,
    preview,
    span,
    start,
    end,
    min,
  ]);
  function coords(e: PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect(),
      w = e.currentTarget.clientWidth,
      h = e.currentTarget.clientHeight,
      x = ((e.clientX - r.left) * w) / r.width,
      y = ((e.clientY - r.top) * h) / r.height;
    return {
      x,
      y,
      w,
      h,
      beat: bounded(start + ((x - LEFT) / (w - LEFT)) * span, start, end),
      pitch: p.pitchRows[bounded(
        rows - 1 - Math.floor(((y - TOP) / (h - TOP)) * rows), 0, rows - 1,
      )],
      value: bounded(1 - ((y - TOP - 4) / (h - TOP - 8)) * (1 - min), min, 1),
    };
  }
  function down(e: PointerEvent<HTMLCanvasElement>) {
    if (p.disabled || e.button !== 0 || gesture.current) return;
    const c = coords(e);
    if (c.x < LEFT || c.y < TOP) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const g: Gesture = { pointerId: e.pointerId, x: c.x, y: c.y, resize: false, hasMoved: false };
    if (p.mode === 'notes') {
      for (let i = p.notes.length - 1; i >= 0; i--) {
        const n = p.notes[i],
          x = xFor(n.start - start, c.w, span),
          width = Math.max(5, (n.length / span) * (c.w - LEFT));
        if (n.pitch === c.pitch && c.x >= x && c.x <= x + width) {
          g.note = n;
          g.resize = c.x >= x + width - Math.min(width * 0.4, 10);
          p.selectNote(n, e.shiftKey);
          if (e.shiftKey) return;
          break;
        }
      }
    } else {
      let nearest = 12;
      for (const point of p.points) {
        const y = TOP + 4 + ((1 - point.value) / (1 - min)) * (c.h - TOP - 8);
        const dist = Math.hypot(xFor(point.beat - start, c.w, span) - c.x, y - c.y);
        if (dist < nearest) {
          nearest = dist;
          g.point = point;
        }
      }
      if (g.point) p.selectPoint(g.point);
    }
    if (e.shiftKey && p.mode === 'notes') return;
    gesture.current = g;
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId || p.disabled) return;
    const c = coords(e),
      dx = c.x - g.x,
      dy = c.y - g.y;
    if (!g.hasMoved && Math.hypot(dx, dy) < 3) return;
    g.hasMoved = true;
    if (g.note) {
      const n = g.note,
        delta = (dx / (c.w - LEFT)) * span;
      if (g.resize)
        g.preview = {
          ...n,
          length: bounded(
            snapped(n.start + n.length + delta, p.grid) - n.start,
            MIN_LENGTH,
            2 * p.beats - n.start,
          ),
        };
      else
        g.preview = {
          ...n,
          start: bounded(
            Math.abs(dx) > 2 ? snapped(n.start + delta, p.grid) : n.start,
            0,
            Math.min(p.beats - (p.grid || MIN_LENGTH), 2 * p.beats - n.length),
          ),
          pitch: draggedPitch(
            p.pitchRows, n.pitch, Math.round((dy / (c.h - TOP)) * rows), p.chromaticRows,
          ),
        };
    } else if (g.point) {
      const value = bounded(g.point.value - (dy / (c.h - TOP - 8)) * (1 - min), min, 1);
      g.preview = {
        beat:
          Math.abs(dx) > 2
            ? bounded(snapped(g.point.beat + (dx / (c.w - LEFT)) * span, p.grid), 0, 2 * p.beats)
            : g.point.beat,
        value: p.pedal ? Number(value >= 0.5) : value,
      };
    }
    setPreview({ ...g });
  }
  function up(e: PointerEvent<HTMLCanvasElement>) {
    const g = gesture.current;
    if (g?.pointerId !== e.pointerId) return;
    gesture.current = null;
    setPreview(null);
    if (!g || p.disabled) return;
    const c = coords(e);
    if (g.note && g.preview) p.changeNote(g.note, g.preview as NoteValues);
    else if (g.point && g.preview) p.changePoint(g.point, g.preview as Values);
    else if (!g.note && !g.point && !g.hasMoved) {
      if (p.mode === 'notes') {
        if (c.beat < p.beats)
          p.addNote(
            bounded(
              snapped(c.beat, p.grid),
              start,
              Math.min(end, p.beats) - (p.grid || MIN_LENGTH),
            ),
            c.pitch,
          );
      } else
        p.changePoint(null, {
          beat: bounded(snapped(c.beat, p.grid), 0, 2 * p.beats),
          value: p.pedal ? Number(c.value >= 0.5) : c.value,
        });
    }
  }
  return (
    <canvas
      ref={canvas}
      className={'pe-grid ' + p.mode}
      role="img"
      aria-label={p.mode === 'notes' ? 'Editable piano roll' : 'Editable automation lane'}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={(e) => {
        if (gesture.current?.pointerId !== e.pointerId) return;
        gesture.current = null;
        setPreview(null);
      }}
      onLostPointerCapture={(e) => {
        if (gesture.current?.pointerId !== e.pointerId) return;
        gesture.current = null;
        setPreview(null);
      }}
    />
  );
}
