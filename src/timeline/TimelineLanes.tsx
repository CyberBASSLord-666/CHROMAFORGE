import { useTrackPages } from '../ui/TrackPages';
import {
  memo,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { getAssetPeaks } from './assets';
import {
  sourceAtBeat,
  takeEnd,
  type TimelineAsset,
  type TimelineState,
  type TimelineTake,
  type TimelineTrack,
  type CompSection,
} from './model';

const palette = ['#93e5ae', '#69dbdf', '#cea3fa', '#eca980', '#92b9fc', '#e799b9'];
const between = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const short = (x: number) => Number(x.toFixed(3));
interface Clip {
  startBeat: number;
  endBeat: number;
  takeId: string;
}

const Strip = memo(function Strip({
  track,
  take,
  assets,
  peaks,
  start,
  span,
}: {
  track: TimelineTrack;
  take?: TimelineTake;
  assets: TimelineAsset[];
  peaks: Map<string, Float32Array>;
  start: number;
  span: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const draw = () => {
      const width = Math.max(1, Math.round(canvas.clientWidth)),
        height = 36;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.ceil(width * dpr);
      canvas.height = height * dpr;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const grid = 2 ** Math.ceil(Math.log2(span / 14));
      ctx.strokeStyle = '#313c44';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let b = Math.ceil(start / grid) * grid; b < start + span; b += grid) {
        const x = ((b - start) / span) * width;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      ctx.stroke();
      const clips: Clip[] = take
        ? [{ startBeat: take.startBeat, endBeat: takeEnd(take), takeId: take.id }]
        : track.sections;
      const sources = new Map(track.takes.map((k, i) => [k.id, { k, i }]));
      const pool = new Map(assets.map((a) => [a.id, a]));
      for (const c of clips) {
        if (c.endBeat <= start) continue;
        if (c.startBeat >= start + span) break;
        const info = sources.get(c.takeId);
        if (!info) continue;
        const { k, i } = info,
          asset = pool.get(k.assetId);
        if (!asset) continue;
        const color = palette[i % palette.length],
          l = between(((c.startBeat - start) / span) * width, 0, width),
          r = between(((c.endBeat - start) / span) * width, 0, width);
        ctx.fillStyle = color + '30';
        ctx.fillRect(l, 2, Math.max(1, r - l), height - 4);
        ctx.fillStyle = color;
        ctx.fillRect(l, 2, Math.max(1, r - l), 2);
        ctx.fillRect(l, 2, 1, height - 4);
        const bins = peaks.get(asset.id);
        if (bins?.length) {
          ctx.beginPath();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          for (let x = Math.ceil(l); x < r; x++) {
            const b = start + ((x + 0.5) * span) / width,
              second = sourceAtBeat(k, b),
              index = Math.min(
                bins.length - 1,
                Math.floor((second / asset.duration) * bins.length),
              );
            const amplitude = between(bins[Math.max(0, index)], 0, 1) * 14;
            ctx.moveTo(x + 0.5, 18 - amplitude);
            ctx.lineTo(x + 0.5, 18 + Math.max(0.5, amplitude));
          }
          ctx.stroke();
        }
        if (take) {
          ctx.fillStyle = '#ece6fd';
          for (const m of take.warp) {
            const x = ((take.startBeat + m.beat - start) / span) * width;
            if (x >= l && x <= r) {
              ctx.beginPath();
              ctx.moveTo(x - 3, 4);
              ctx.lineTo(x + 3, 4);
              ctx.lineTo(x, 9);
              ctx.fill();
            }
          }
        }
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [track, take, assets, peaks, start, span]);
  return <canvas ref={ref} aria-hidden="true" />;
});

interface LaneProps {
  timeline: TimelineState;
  trackId?: string;
  linkedTrackIds?: string[];
  takeId?: string;
  section?: CompSection;
  selection?: { startBeat: number; endBeat: number };
  cursor: number;
  playing: boolean;
  onTrack: (track: TimelineTrack) => void;
  onTake: (tr: TimelineTrack, take: TimelineTake) => void;
  onSection: (tr: TimelineTrack, section: CompSection) => void;
  onRange: (tr: TimelineTrack, take: TimelineTake, a: number, b: number) => void;
  onSeek: (v: number) => void;
  onAudition: (take: TimelineTake, at: number) => void;
  onStopAudition: () => void;
}
export function TimelineLanes({
  timeline,
  trackId,
  linkedTrackIds,
  takeId,
  section,
  selection,
  cursor,
  playing,
  onTrack,
  onTake,
  onSection,
  onRange,
  onSeek, onAudition, onStopAudition,
}: LaneProps) {
  const [scrub, setScrub] = useState(false);
  const [zoom, setZoom] = useState(32),
    [left, setLeft] = useState(0),
    [follow, setFollow] = useState(true),
    [snap, setSnap] = useState(0.25);
  const [peaks, setPeaks] = useState<Map<string, Float32Array>>(() => new Map());
  const trackPages = useTrackPages(timeline.tracks, trackId, 'Timeline');
  const ids = Array.from(new Set(trackPages.visible.flatMap((t) => t.takes.map((k) => k.assetId)))).join(',');
  useEffect(() => {
    let alive = true;
    const map = new Map<string, Float32Array>();
    void Promise.all(
      (ids ? ids.split(',') : []).map(async (id) => {
        try {
          const bins = await getAssetPeaks(id);
          if (bins) map.set(id, bins);
        } catch {
          /* Metadata and edits remain accessible when source storage is unavailable. */
        }
      }),
    ).then(() => {
      if (alive) setPeaks(map);
    });
    return () => {
      alive = false;
    };
  }, [ids]);
  const span = Math.min(timeline.lengthBeats, zoom);
  const start = between(
    follow && (playing || cursor < left || cursor > left + span)
      ? Math.floor(cursor / span) * span
      : left,
    0,
    timeline.lengthBeats - span,
  );
  const bounded = (v: number) => between(v, 0, timeline.lengthBeats);
  const project = (e: PointerEvent<HTMLButtonElement>, useGrid = true) => {
    const b = e.currentTarget.getBoundingClientRect();
    const raw = start + between((e.clientX - b.left) / b.width, 0, 1) * span;
    return bounded(useGrid && snap ? Math.round(raw / snap) * snap : raw);
  };
  const position = useRef<{ beat: number; x: number; id: number; scrub: boolean; when: number; timer?: ReturnType<typeof setTimeout> } | null>(null);
  useEffect(() => {
    const cancel = () => {
      if (position.current?.scrub) {
        clearTimeout(position.current.timer);
        position.current = null;
        onStopAudition();
      }
    };
    const hide = () => { if (document.hidden) cancel(); };
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', hide);
    return () => {
      cancel();
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [onStopAudition]);
  const [drag, setDrag] = useState<{ take: string; lo: number; hi: number } | null>(null);
  const keySeek = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? 4 : snap || 0.25;
    let next: number;
    if (e.key === 'ArrowLeft') next = cursor - step;
    else if (e.key === 'ArrowRight') next = cursor + step;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = timeline.lengthBeats;
    else return;
    e.preventDefault();
    next = bounded(next);
    if (next < start || next > start + span) setLeft(Math.floor(next / span) * span);
    onSeek(next);
  };
  const track = timeline.tracks.find((t) => t.id === trackId);
  const selectedTake = track?.takes.find((k) => k.id === takeId);
  function row(t: TimelineTrack, k?: TimelineTake) {
    const active = k ? k.id === takeId : t.id === trackId;
    const hit = (v: number) => t.sections.find((c) => c.startBeat <= v && v < c.endBeat);
    const select = (v: number) => {
      if (k) {
        onTake(t, k);
      } else {
        const c = hit(v);
        if (c) onSection(t, c);
        else onTrack(t);
      }
      onSeek(v);
    };
    const highlight =
      k && drag?.take === k.id
        ? { startBeat: drag.lo, endBeat: drag.hi }
        : k?.id === takeId && k
          ? selection
          : !k && linkedTrackIds?.includes(t.id)
            ? (selection ?? section)
            : !k && t.id === trackId
              ? section
              : undefined;
    const a = highlight ? between((highlight.startBeat - start) / span, 0, 1) : 0;
    const b = highlight ? between((highlight.endBeat - start) / span, 0, 1) : 0;
    return (
      <div
        className={'tl-row' + (k ? ' tl-take-row' : '') + (active ? ' current' : '')}
        key={k?.id ?? t.id}
      >
        <button
          className="tl-row-title"
          type="button"
          title={k?.name ?? t.name}
          aria-pressed={active}
          onClick={() => (k ? onTake(t, k) : onTrack(t))}
        >
          {k ? <span className="tl-lane-index">{t.takes.indexOf(k) + 1}</span> : <i />}
          <span>{k?.name ?? t.name}</span>
        </button>
        <button
          className="tl-strip"
          type="button"
          aria-label={k ? (scrub ? 'Scrub take ' : 'Select range on take ') + k.name : 'Scrub track ' + t.name}
          onKeyDown={keySeek}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0 || position.current) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const listening = !!k && scrub;
            const beat = project(e, !listening);
            position.current = {beat, x:e.clientX, id:e.pointerId, scrub:listening, when:performance.now()};
            if (listening && k) {
              select(beat);
              if (beat >= k.startBeat && beat < takeEnd(k)) onAudition(k,beat);
            }
          }}
          onPointerMove={(e) => {
            const p = position.current;
            if (p?.scrub && k && p.id === e.pointerId) {
              const beat = project(e, false);
              if (beat < k.startBeat || beat >= takeEnd(k)) {
                clearTimeout(p.timer); p.timer = undefined; onStopAudition(); return;
              }
              if (Math.abs(e.clientX - p.x) < 2) return;
              p.x = e.clientX; p.beat = beat;
              const hearLatest = () => {
                p.timer = undefined;
                if (position.current !== p) return;
                p.when = performance.now();
                onAudition(k, p.beat);
              };
              if (!p.timer) {
                const remaining = 65 - (performance.now() - p.when);
                if (remaining > 0) p.timer = setTimeout(hearLatest, remaining);
                else hearLatest();
              }
              return;
            }
            if (k && p?.id === e.pointerId && Math.abs(e.clientX - p.x) > 3) {
              const v = project(e);
              setDrag({ take: k.id, lo: Math.min(p.beat, v), hi: Math.max(p.beat, v) });
            }
          }}
          onPointerUp={(e) => {
            const p = position.current;
            if (!p || p.id !== e.pointerId) return;
            position.current = null;
            setDrag(null);
            if (p.scrub) { clearTimeout(p.timer); onStopAudition(); onSeek(project(e, false)); return; }
            const v = project(e);
            if (k && Math.abs(e.clientX - p.x) > 3) {
              const lo = Math.max(k.startBeat, Math.min(v, p.beat)),
                hi = Math.min(takeEnd(k), Math.max(v, p.beat));
              if (hi > lo) {
                onRange(t, k, lo, hi);
                onSeek(lo);
                return;
              }
            }
            select(v);
          }}
          onLostPointerCapture={(e) => {
            if (e.target === e.currentTarget && position.current?.id === e.pointerId) {
              if (position.current.scrub) { clearTimeout(position.current.timer); onStopAudition(); }
              position.current = null;
              setDrag(null);
            }
          }}
          onPointerCancel={(e) => {
            if (position.current?.id !== e.pointerId) return;
            if (position.current.scrub) { clearTimeout(position.current.timer); onStopAudition(); }
            position.current = null;
            setDrag(null);
          }}
          onClick={(e) => {
            if (e.detail === 0) select(cursor);
          }}
        >
          <Strip
            track={t}
            take={k}
            assets={timeline.assets}
            peaks={peaks}
            start={start}
            span={span}
          />
          {b > a && (
            <i className="tl-region" style={{ left: a * 100 + '%', width: (b - a) * 100 + '%' }} />
          )}
          <i className="tl-playhead" />
        </button>
      </div>
    );
  }
  const grid = 2 ** Math.ceil(Math.log2(span / 7));
  const marks: number[] = [];
  for (let b = Math.ceil(start / grid) * grid; b < start + span; b += grid) marks.push(b);
  return (
    <div className="tl-overview">
      {trackPages.controls}
      <div className="tl-navigate">
        <div className="tl-zoom">
          <button
            type="button"
            aria-label="Previous timeline page"
            disabled={start <= 0}
            onClick={() => {
              setFollow(false);
              setLeft(Math.max(0, start - span));
            }}
          >
            ‹
          </button>
          <button
            type="button"
            aria-label="Zoom timeline in"
            disabled={span <= 1}
            onClick={() => {
              setZoom(Math.max(1, span / 2));
              setLeft(between(cursor - span / 4, 0, timeline.lengthBeats - span / 2));
            }}
          >
            ＋
          </button>
          <button
            type="button"
            aria-label="Zoom timeline out"
            disabled={span >= timeline.lengthBeats}
            onClick={() => {
              setZoom(Math.min(timeline.lengthBeats, span * 2));
              setLeft(Math.max(0, start - span / 2));
            }}
          >
            −
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(timeline.lengthBeats);
              setLeft(0);
            }}
          >
            Fit session
          </button>
          {selectedTake && (
            <button
              type="button"
              onClick={() => {
                const width = Math.min(
                  timeline.lengthBeats,
                  Math.max(1, takeEnd(selectedTake) - selectedTake.startBeat),
                );
                setFollow(false);
                setZoom(width);
                setLeft(between(selectedTake.startBeat, 0, timeline.lengthBeats - width));
              }}
            >
              Fit take
            </button>
          )}
          <button
            type="button"
            aria-label="Next timeline page"
            disabled={start + span >= timeline.lengthBeats}
            onClick={() => {
              setFollow(false);
              setLeft(start + span);
            }}
          >
            ›
          </button>
        </div>
        <label>
          Grid
          <select
            aria-label="Timeline snap grid"
            value={snap}
            onChange={(e) => setSnap(+e.target.value)}
          >
            <option value="0">Free</option>
            <option value="0.25">¼ beat</option>
            <option value="0.5">½ beat</option>
            <option value="1">1 beat</option>
            <option value="4">1 bar</option>
          </select>
        </label>
        <label className="tl-check"><input type="checkbox" checked={scrub}
          onChange={(e) => {onStopAudition(); setScrub(e.target.checked);}} />Scrub take lanes</label>
        <label className="tl-check">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          Follow playhead
        </label>
      </div>
      <div
        className="tl-scroll"
        style={{ '--tl-cursor': ((cursor - start) / span) * 100 + '%' } as CSSProperties}
      >
        <div className="tl-row tl-ruler">
          <span>BEATS</span>
          <div>
            {timeline.punch && timeline.punch.startBeat < start + span && timeline.punch.endBeat > start && (
              <i className="tl-punch-band" role="img" aria-label={'Punch range, beats ' + short(timeline.punch.startBeat) + ' to ' + short(timeline.punch.endBeat)}
                style={{ left: 100 * between((timeline.punch.startBeat - start) / span, 0, 1) + '%',
                  right: 100 * (1 - between((timeline.punch.endBeat - start) / span, 0, 1)) + '%' }} />
            )}
            {marks.map((b) => (
              <span style={{ left: ((b - start) / span) * 100 + '%' }} key={b}>
                {short(b)}
              </span>
            ))}
            <i className="tl-playhead" />
          </div>
        </div>
        {trackPages.visible.map((t) => (
          <div key={t.id}>
            {row(t)}
            {t.id === trackId && t.takes.map((k) => row(t, k))}
          </div>
        ))}
        {!track && <p className="tl-empty">Import or record a take to see its waveform here.</p>}
      </div>
      {track?.takes.length ? (
        <p className="tl-hint">
          Click a track to place the cursor. With Scrub take lanes on, hold a take waveform to hear
          its source, drag to change the listening position, then release to stop. Turn it off to
          select a passage. Arrow keys move the cursor.
        </p>
      ) : null}
    </div>
  );
}
