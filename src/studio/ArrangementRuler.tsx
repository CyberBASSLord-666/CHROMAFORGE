import { useTrackPages } from '../ui/TrackPages';
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { AudioLines, Grid2X2, Piano } from 'lucide-react';
import { noteSpans } from '../loop/phrase';
import { getAssetPeaks } from '../timeline/assets';
import { sourceAtBeat, type TimelineState, type TimelineTake } from '../timeline/model';
import { ArrangementClock } from './tempoClock';
import { studioTempoMap } from './conductor';
import type { StudioClip, StudioState } from './model';
import type { StudioPlayback } from './playback';

export interface DisplayRegion {
  id: string;
  name: string;
  start: number;
  length: number;
  offset?: number;
  clip?: StudioClip;
  take?: TimelineTake;
}
export interface DisplayLane {
  id: string;
  name: string;
  kind: 'synth' | 'drums' | 'sample' | 'audio';
  regions: DisplayRegion[];
  mute: boolean;
}
export interface RegionKey {
  lane: string;
  id: string;
}
const colors = { synth: '#ac9cfb', drums: '#fda372', sample: '#73cee1', audio: '#85d7bb' };
const clipboardKeys: Readonly<Partial<Record<string, 'copy' | 'cut' | 'paste'>>> = {
  c: 'copy', x: 'cut', v: 'paste',
};
const typeNames = { synth: 'MIDI', drums: 'Drums', sample: 'Sample', audio: 'Audio' };
const notePreviews = new WeakMap<StudioClip, { beat: number; end: number; note: number }[]>();
function notesOf(clip: StudioClip) {
  let points = notePreviews.get(clip);
  if (!points) {
    points = [];
    if (clip.kind === 'synth')
      for (const layer of clip.phrase.layers) {
        points.push(...noteSpans(layer.events).slice(0, 128 - points.length));
        if (points.length === 128) break;
      }
    if (clip.kind === 'drums') {
      points = clip.hits
        ? clip.hits
            .slice(0, 128)
            .map((h) => ({ beat: h.beat, end: h.beat + (h.duration ?? 0.1), note: h.note }))
        : clip.steps.flatMap((line, row) =>
            line.flatMap((hit, i) =>
              hit ? [{ beat: i / 4, end: i / 4 + 0.13, note: 36 + row }] : [],
            ),
          );
    }
    notePreviews.set(clip, points);
  }
  return points;
}
const round = (n: number) => Number(n.toFixed(5));
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

const LaneCanvas = memo(function LaneCanvas({
  lane,
  left,
  span,
  selectedId,
  studio,
  timeline,
  bpm,
  peaks,
}: {
  lane: DisplayLane;
  left: number;
  span: number;
  selectedId?: string;
  studio: StudioState;
  timeline: TimelineState;
  bpm: number;
  peaks: Map<string, Float32Array>;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const songClock = new ArrangementClock(studioTempoMap(studio, bpm));
    const takeClock = new ArrangementClock(timeline.tempo);
    const draw = () => {
      const w = Math.max(1, Math.round(canvas.clientWidth)),
        h = 48,
        dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const x = (beat: number) => ((beat - left) * w) / span;
      const stride = 2 ** Math.ceil(Math.log2(span / 12));
      ctx.fillStyle = '#324043';
      for (let b = Math.ceil(left / stride) * stride; b < left + span; b += stride)
        ctx.fillRect(Math.round(x(b)), 0, 1, h);
      ctx.globalAlpha = lane.mute ? 0.6 : 1;
      let lastPixel = -1;
      const hue = colors[lane.kind];
      for (const r of lane.regions) {
        if (r.start + r.length <= left) continue;
        if (r.start >= left + span) break;
        const l = clamp(x(r.start), 0, w),
          right = clamp(x(r.start + r.length), 0, w);
        if (Math.floor(right) === lastPixel && r.id !== selectedId) continue;
        lastPixel = Math.floor(right);
        ctx.fillStyle = hue + '30';
        ctx.fillRect(l, 3, Math.max(1, right - l - 1), h - 6);
        ctx.fillStyle = hue;
        ctx.fillRect(l, 3, Math.max(1, right - l - 1), 2);
        ctx.save();
        ctx.beginPath();
        ctx.rect(l, 3, Math.max(1, right - l - 1), h - 6);
        ctx.clip();
        if (right - l > 30) {
          ctx.font = '11px system-ui,sans-serif';
          ctx.fillStyle = '#f1f1f5';
          ctx.fillText(r.name, l + 5, 17);
          if (r.clip) {
            const points = notesOf(r.clip),
              pitches = points.map((n) => n.note);
            const low = Math.min(...pitches),
              high = Math.max(...pitches);
            const period =
              r.clip.kind === 'synth'
                ? r.clip.phrase.bars * 4
                : r.clip.kind === 'drums'
                  ? (r.clip.beats ?? 4)
                  : 4;
            const origin = r.start - (r.offset ?? 0);
            const first = Math.max(0, Math.floor((Math.max(left, r.start) - origin) / period));
            const stop = Math.min(
              first + 64,
              Math.ceil((Math.min(left + span, r.start + r.length) - origin) / period),
            );
            ctx.fillStyle = hue;
            for (let cycle = first; cycle < stop; cycle++)
              for (const n of points) {
                const start = origin + cycle * period + n.beat;
                ctx.fillRect(
                  x(start),
                  40 - ((n.note - low) * 15) / Math.max(1, high - low),
                  Math.max(2, ((n.end - n.beat) * w) / span - 1),
                  2.5,
                );
              }
          } else if (r.take) {
            const bins = peaks.get(r.take.assetId),
              asset = timeline.assets.find((a) => a.id === r.take?.assetId);
            if (bins && asset) {
              ctx.strokeStyle = hue;
              ctx.beginPath();
              for (let pos = Math.ceil(l); pos < right; pos += 2) {
                const beat = takeClock.beatAt(songClock.secondsAt(left + (pos * span) / w));
                const sample = sourceAtBeat(r.take, beat) / asset.duration;
                const amplitude =
                  10 * (bins[clamp(Math.floor(sample * bins.length), 0, bins.length - 1)] || 0);
                ctx.moveTo(pos, 33 - amplitude);
                ctx.lineTo(pos, 33 + Math.max(0.5, amplitude));
              }
              ctx.stroke();
            }
          }
        }
        if (r.id === selectedId) {
          ctx.strokeStyle = '#f3f9e9';
          ctx.lineWidth = 2;
          ctx.strokeRect(l + 1, 4, Math.max(0, right - l - 3), h - 8);
        }
        ctx.restore();
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [lane, left, span, selectedId, studio, timeline, bpm, peaks]);
  return <canvas ref={ref} aria-hidden="true" />;
});

export function ArrangementRuler({
  lanes,
  studio,
  timeline,
  bpm,
  player,
  cursor,
  onCursor,
  timeRange, onTimeRange, onVisitEdit, onClipboard,
  selected,
  onSelect,
  onMove,
  snap,
}: {
  lanes: DisplayLane[];
  studio: StudioState;
  timeline: TimelineState;
  bpm: number;
  player: StudioPlayback;
  cursor: number;
  onCursor: (b: number) => void;
  timeRange?: { start: number; end: number };
  onTimeRange: (start: number, end: number) => void;
  onClipboard: (command: 'copy' | 'cut' | 'paste') => void;
  onVisitEdit: (direction: 'previous' | 'next') => void;
  selected: RegionKey | null;
  onSelect: (key: RegionKey) => void;
  onMove: (key: RegionKey, beat: number) => void;
  snap: number;
}) {
  const [span, setSpan] = useState(16),
    [left, setLeft] = useState(0),
    [follow, setFollow] = useState(true);
  const [peaks, setPeaks] = useState(new Map<string, Float32Array>());
  const stage = useRef<HTMLDivElement>(null),
    drag = useRef<{ pointer: number; x: number; initial: number; region?: DisplayRegion } | null>(
      null,
    );
  const rangeDrag = useRef<{ pointer: number; x: number; anchor: number; moved: boolean } | null>(null);
  const keyRange = useRef<{ anchor: number; focus: number } | null>(null);
  const trackPages = useTrackPages(lanes, selected?.lane, 'Arrangement');
  const ids = Array.from(new Set(trackPages.visible.flatMap((lane) => lane.regions.flatMap((r) => r.take ? [r.take.assetId] : [])))).join(',');
  useEffect(() => {
    let alive = true;
    void Promise.all(
      (ids ? ids.split(',') : []).map(
        async (id) => [id, await getAssetPeaks(id).catch(() => undefined)] as const,
      ),
    ).then((rows) => {
      if (alive)
        setPeaks(new Map(rows.filter((r): r is readonly [string, Float32Array] => !!r[1])));
    });
    return () => {
      alive = false;
    };
  }, [ids]);
  const end = Math.max(
    4,
    ...lanes.map((l) => l.regions.reduce((last, r) => Math.max(last, r.start + r.length), 0)),
    cursor,
  );
  useEffect(() => {
    const paint = () => {
      const transport = player.getSnapshot(),
        beat = transport.mode === 'arrangement' ? transport.songBeat : cursor;
      if (follow && (beat < left || beat >= left + span))
        setLeft(Math.max(0, Math.floor(beat / span) * span));
      stage.current?.style.setProperty('--arr-playhead', ((beat - left) / span) * 100 + '%');
    };
    paint();
    return player.subscribe(paint);
  }, [player, left, span, cursor, follow]);
  const snapBeat = (n: number) => Math.max(0, snap ? round(Math.round(n / snap) * snap) : round(n));
  const at = (x: number, el: HTMLElement) =>
    left + clamp((x - el.getBoundingClientRect().left - el.clientLeft) / el.clientWidth, 0, 1) * span;
  const rangeLeft = Math.max(left, timeRange?.start ?? left);
  const rangeRight = Math.min(left + span, timeRange?.end ?? left);
  const highlight =
    rangeRight > rangeLeft ? (
      <i
        aria-hidden="true"
        className="arr-time-span"
        style={{
          left: ((rangeLeft - left) / span) * 100 + '%',
          width: ((rangeRight - rangeLeft) / span) * 100 + '%',
        }}
      />
    ) : null;
  const marks = Array.from({ length: 8 }, (_, i) => round(left + (span * i) / 8));
  return (
    <div className="arr-ruler-panel">
      {trackPages.controls}
      <div className="arr-window">
        <strong>
          Song beats {round(left)}–{round(left + span)}
        </strong>
        <div>
          <label className="arr-follow">
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
            Follow playhead
          </label>
          <button
            type="button"
            aria-label="Previous arrangement page"
            disabled={left <= 0}
            onClick={() => {
              setFollow(false);
              setLeft(Math.max(0, left - span));
            }}
          >
            ‹
          </button>
          <button
            type="button"
            aria-label="Zoom arrangement in"
            disabled={span <= 1}
            onClick={() => setSpan(Math.max(1, span / 2))}
          >
            ＋
          </button>
          <button
            type="button"
            aria-label="Zoom arrangement out"
            disabled={span >= 65536}
            onClick={() => setSpan(Math.min(65536, span * 2))}
          >
            −
          </button>
          <button
            type="button"
            onClick={() => {
              setSpan(Math.max(4, 2 ** Math.ceil(Math.log2(end))));
              setLeft(0);
            }}
          >
            Fit song
          </button>
          <button
            type="button"
            aria-label="Next arrangement page"
            disabled={left + span >= 65536}
            onClick={() => {
              setFollow(false);
              setLeft(left + span);
            }}
          >
            ›
          </button>
        </div>
      </div>
      <div
        ref={stage}
        className="arr-board"
        style={{ '--arr-playhead': ((cursor - left) / span) * 100 + '%' } as CSSProperties}
      >
        <div className="arr-row arr-scale">
          <span>TRACK</span>
          <button
            aria-label="Set song cursor on ruler"
            type="button"
            title="Click to set the cursor. Drag or use Shift+arrows to select time. Ctrl+arrows or Command+arrows jump between edits."
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return;
              keyRange.current = null;
              e.currentTarget.setPointerCapture(e.pointerId);
              rangeDrag.current = {
                pointer: e.pointerId,
                x: e.clientX,
                anchor: snapBeat(at(e.clientX, e.currentTarget)),
                moved: false,
              };
            }}
            onPointerMove={(e) => {
              const drag = rangeDrag.current;
              if (!drag || drag.pointer !== e.pointerId) return;
              if (Math.abs(e.clientX - drag.x) > 4) drag.moved = true;
              if (drag.moved)
                onTimeRange(
                  drag.anchor,
                  snapBeat(at(e.clientX, e.currentTarget)),
                );
            }}
            onPointerUp={(e) => {
              const drag = rangeDrag.current;
              if (!drag || drag.pointer !== e.pointerId) return;
              rangeDrag.current = null;
              const beat = snapBeat(at(e.clientX, e.currentTarget));
              if (drag.moved || Math.abs(e.clientX - drag.x) > 4)
                onTimeRange(drag.anchor, beat);
              else onCursor(beat);
            }}
            onPointerCancel={() => {
              rangeDrag.current = null;
            }}
            onLostPointerCapture={() => {
              rangeDrag.current = null;
            }}
            onBlur={() => {
              keyRange.current = null;
            }}
            aria-keyshortcuts="Control+C Meta+C Control+X Meta+X Control+V Meta+V"
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
                const clipboard = clipboardKeys[e.key.toLowerCase()];
                if (clipboard) {
                  e.preventDefault();
                  if (!e.repeat) onClipboard(clipboard);
                  return;
                }
              }
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              if (e.ctrlKey || e.metaKey) {
                keyRange.current = null;
                onVisitEdit(e.key === 'ArrowRight' ? 'next' : 'previous');
                return;
              }
              const delta = (e.key === 'ArrowRight' ? 1 : -1) * (snap || 0.25);
              if (e.shiftKey) {
                const range = keyRange.current ?? {
                  anchor: cursor,
                  focus: cursor,
                };
                range.focus = snapBeat(range.focus + delta);
                keyRange.current = range;
                onTimeRange(range.anchor, range.focus);
              } else {
                keyRange.current = null;
                onCursor(snapBeat(cursor + delta));
              }
            }}
          >
            {highlight}
            {studio.locators
              ?.filter((m) => m.beat >= left && m.beat < left + span)
              .map((m) => (
                <i
                  key={m.id}
                  aria-hidden="true"
                  title={m.name + ' · beat ' + round(m.beat)}
                  className="arr-flag"
                  style={{ left: ((m.beat - left) / span) * 100 + '%' }}
                />
              ))}
            {marks.map((b, i) => (
              <span key={i} style={{ left: i * 12.5 + '%' }}>
                {b}
              </span>
            ))}
            <i className="arr-needle" />
          </button>
        </div>
        {trackPages.visible.map((l) => {
          const Icon = l.kind === 'synth' ? Piano : l.kind === 'drums' ? Grid2X2 : AudioLines;
          const title = typeNames[l.kind] + ' lane ' + l.name;
          return (
            <div key={l.id} className="arr-row">
              <div
                title={title}
                className="arr-name"
                style={{ '--lane-color': colors[l.kind] } as CSSProperties}
              >
                <Icon size={15} />
                <span>
                  <strong>{l.name}</strong>
                  <small>
                    {typeNames[l.kind]}
                    {l.mute ? ' · Muted' : ''}
                  </small>
                </span>
              </div>
              <button
                type="button"
                className="arr-strip"
                aria-label={title}
                title="Click to select or place the cursor. Drag a region to move it."
                onPointerDown={(e) => {
                  if (!e.isPrimary || e.button !== 0) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const b = at(e.clientX, e.currentTarget);
                  drag.current = {
                    pointer: e.pointerId,
                    x: e.clientX,
                    initial: b,
                    region: l.regions.find((r) => r.start <= b && r.start + r.length > b),
                  };
                }}
                onPointerUp={(e) => {
                  const p = drag.current;
                  if (!p || p.pointer !== e.pointerId) return;
                  drag.current = null;
                  const beat = at(e.clientX, e.currentTarget);
                  if (p.region) {
                    const key = { lane: l.id, id: p.region.id };
                    onSelect(key);
                    if (Math.abs(e.clientX - p.x) > 5) {
                      onMove(key, snapBeat(p.region.start + beat - p.initial));
                      return;
                    }
                  }
                  onCursor(snapBeat(beat));
                }}
                onPointerCancel={() => {
                  drag.current = null;
                }}
                onLostPointerCapture={() => {
                  drag.current = null;
                }}
                onClick={(e) => {
                  if (!e.detail && l.regions[0]) onSelect({ lane: l.id, id: l.regions[0].id });
                }}
              >
                <LaneCanvas
                  lane={l}
                  left={left}
                  span={span}
                  selectedId={selected?.lane === l.id ? selected.id : undefined}
                  studio={studio}
                  timeline={timeline}
                  bpm={bpm}
                  peaks={peaks}
                />
                {highlight}
                <i className="arr-needle" />
              </button>
            </div>
          );
        })}
        {!lanes.length && (
          <p className="arr-empty">
            Add a MIDI clip or an audio file at the cursor to start your song.
          </p>
        )}
      </div>
    </div>
  );
}
