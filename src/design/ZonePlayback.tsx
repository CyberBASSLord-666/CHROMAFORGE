import { useEffect, useMemo, useRef } from 'react';
import { decodeUserSample, type UserSample, type UserZone } from '../model/userInstrument';

const bins = 192;
function envelope(sample: UserSample) {
  const { pcm, right } = decodeUserSample(sample);
  const peaks = new Float32Array(bins);
  for (let bin = 0; bin < bins; ++bin) {
    const from = Math.floor((bin * pcm.length) / bins),
      to = Math.max(from + 1, Math.floor(((bin + 1) * pcm.length) / bins));
    const step = Math.max(1, Math.floor((to - from) / 64));
    for (let i = from; i < to; i += step)
      peaks[bin] = Math.max(peaks[bin], Math.abs(pcm[i] / 32768), right ? Math.abs(right[i] / 32768) : 0);
  }
  return peaks;
}
function TrimWave({
  sample, start, end, loopStart, loopEnd,
}: {
  sample: UserSample;
  start: number;
  end: number;
  loopStart?: number;
  loopEnd?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const peaks = useMemo(() => envelope(sample), [sample]);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const width = bins * 3,
      height = 64;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#10161b';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#23413e';
    ctx.fillRect(start * width, 0, (end - start) * width, height);
    for (let i = 0; i < bins; ++i) {
      ctx.fillStyle = i / bins >= start && i / bins < end ? '#9fdfcd' : '#58616a';
      const h = Math.max(1, peaks[i] * 58);
      ctx.fillRect(i * 3, (height - h) / 2, 2, h);
    }
    if (loopStart !== undefined && loopEnd !== undefined) {
      ctx.strokeStyle = '#ffc477';
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(loopStart * width + 0.5, 3.5, (loopEnd - loopStart) * width - 1, height - 7);
      ctx.setLineDash([]);
    }
    ctx.fillStyle = '#e6f6f0';
    for (const edge of [start, end])
      ctx.fillRect(Math.min(width - 2, Math.round(edge * width)), 0, 2, height);
  }, [peaks, start, end, loopStart, loopEnd]);
  return (
    <canvas
      ref={canvas}
      width={bins * 3}
      height={64}
      role="img"
      aria-label={
        sample.name +
        ' waveform, playing ' +
        Math.round(start * 100) +
        ' to ' +
        Math.round(end * 100) +
        ' percent'
      }
    />
  );
}
export function ZonePlayback({
  zone,
  sample,
  shortestFrames,
  change,
}: {
  zone: UserZone;
  sample: UserSample;
  shortestFrames: number;
  change: (settings: Partial<UserZone>) => void;
}) {
  const start = zone.start ?? 0,
    end = zone.end ?? 1,
    gain = zone.gainDb ?? 0;
  const percent = (v: number) => Math.round(v * 1000) / 10;
  const loopStart = zone.loopStart ?? start;
  const loopEnd = zone.loopEnd ?? end;
  const minimumLoop = Math.max(0.001, 2 / shortestFrames);
  const canAdjustLoop = end - start > minimumLoop;
  function changeTrim(nextStart: number, nextEnd: number) {
    const left = Math.max(nextStart, loopStart);
    const right = Math.min(nextEnd, loopEnd);
    const keepLoopBounds = zone.loop && right - left >= minimumLoop;
    change({
      start: nextStart, end: nextEnd,
      loopStart: keepLoopBounds && zone.loopStart !== undefined && left > nextStart ? left : undefined,
      loopEnd: keepLoopBounds && zone.loopEnd !== undefined && right < nextEnd ? right : undefined,
    });
  }
  return (
    <fieldset className="si-test si-playback">
      <legend>Zone playback</legend>
      <TrimWave sample={sample} start={start} end={end} loopStart={zone.loop ? loopStart : undefined} loopEnd={zone.loop ? loopEnd : undefined} />
      <div className="si-grid">
        <label>
          Trim start · {percent(start)}%
          <input
            aria-label="Trim start"
            type="range"
            step={0.1}
            min={0}
            max={Math.max(0, percent(end) - 0.1)}
            value={percent(start)}
            aria-valuetext={percent(start) + ' percent'}
            onChange={(e) => changeTrim(Number(e.target.value) / 100, end)}
          />
        </label>
        <label>
          Trim end · {percent(end)}%
          <input
            aria-label="Trim end"
            type="range"
            step={0.1}
            min={Math.min(100, percent(start) + 0.1)}
            max={100}
            value={percent(end)}
            aria-valuetext={percent(end) + ' percent'}
            onChange={(e) => changeTrim(start, Number(e.target.value) / 100)}
          />
        </label>
        <label>
          Level · {gain} dB
          <input
            aria-label="Zone level"
            type="range"
            min={-48}
            max={12}
            step={0.1}
            value={gain}
            aria-valuetext={gain + ' decibels'}
            onChange={(e) => change({ gainDb: Number(e.target.value) })}
          />
        </label>
      </div>
      <label className="si-toggle">
        <input
          type="checkbox"
          checked={zone.loop ?? false}
          onChange={(e) => change({ loop: e.target.checked, loopStart: undefined, loopEnd: undefined, loopMode: undefined })}
        />
        Loop while held
      </label>
      {zone.loop && (
        <>
          <div className="si-grid">
            <label>
              Loop start · {percent(loopStart)}%
              <input aria-label="Loop start" type="range" step="any" min={start}
                max={Math.max(start, loopEnd - minimumLoop)} value={loopStart}
                disabled={!canAdjustLoop} aria-valuetext={percent(loopStart) + ' percent'}
                onChange={(e) => change({ loopStart: Number(e.target.value) })} />
            </label>
            <label>
              Loop end · {percent(loopEnd)}%
              <input aria-label="Loop end" type="range" step="any"
                min={Math.min(end, loopStart + minimumLoop)} max={end} value={loopEnd}
                disabled={!canAdjustLoop} aria-valuetext={percent(loopEnd) + ' percent'}
                onChange={(e) => change({ loopEnd: Number(e.target.value) })} />
            </label>
            <label>
              After key or pedal release
              <select value={zone.loopMode ?? 'sustain'} onChange={(e) => change({
                loopMode: e.target.value === 'continuous' ? 'continuous' : undefined,
              })}>
                <option value="sustain">Play the recorded tail</option>
                <option value="continuous">Keep looping during release</option>
              </select>
            </label>
          </div>
          <p>The first pass plays the attack before the loop. The dashed outline marks the part that repeats.</p>
        </>
      )}
      <p>These settings apply to every take in this zone. The waveform shows the first take{sample.channels === 2 ? ', including peaks from both stereo channels' : ''}.</p>
    </fieldset>
  );
}
