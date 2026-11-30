import { useMemo, useState } from 'react';
import {
  EQ_TYPES,
  eqResponse,
  initialBand,
  MAX_EQ_BANDS,
  usesGain,
  usesQ,
  type EqBand,
  type EqType,
} from './parametricEq';

const empty: EqBand[] = [];
const fmt = (n: number) => Number(n.toFixed(2));
function BandControl({
  label,
  unit,
  value,
  min,
  max,
  step,
  logarithmic,
  onChange,
}: {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step: number;
  logarithmic?: boolean;
  onChange: (v: number) => void;
}) {
  const toSlider = (n: number) => (logarithmic ? Math.log(n / min) / Math.log(max / min) : n);
  const fromSlider = (n: number) => (logarithmic ? min * (max / min) ** n : n);
  return (
    <div className="peq-control">
      <label>
        {label}
        {unit && ' (' + unit + ')'}
        <input
          aria-label={label + ' value'}
          type="number"
          key={value}
          defaultValue={value}
          min={min}
          max={max}
          step="any"
          onBlur={(e) => {
            const n = e.currentTarget.valueAsNumber;
            const next = Number.isFinite(n) ? fmt(Math.max(min, Math.min(max, n))) : value;
            e.currentTarget.value = String(next);
            if (next !== value) onChange(next);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
        />
      </label>
      <input
        type="range"
        aria-label={label + ' slider'}
        aria-valuetext={value + ' ' + unit}
        min={logarithmic ? 0 : min}
        max={logarithmic ? 1 : max}
        step={logarithmic ? 0.001 : step}
        value={toSlider(value)}
        onChange={(e) => onChange(fmt(fromSlider(e.currentTarget.valueAsNumber)))}
      />
    </div>
  );
}
function Response({ bands, rate }: { bands: EqBand[]; rate: number }) {
  const top = Math.min(20000, rate * 0.499);
  const plot = useMemo(() => {
    const hz = Array.from({ length: 181 }, (_, i) => 20 * (top / 20) ** (i / 180));
    const db = eqResponse(bands, hz, rate);
    return db
      .map(
        (a, i) =>
          (i === 0 ? 'M' : 'L') +
          ' ' +
          i * 2 +
          ' ' +
          (48 - Math.max(-24, Math.min(24, a)) * 1.8).toFixed(2),
      )
      .join(' ');
  }, [bands, rate, top]);
  const anchors = [100, 1000, Math.min(10000, top)],
    values = eqResponse(bands, anchors, rate);
  const caption = anchors
    .map(
      (hz, i) => (hz >= 1000 ? fmt(hz / 1000) + ' kHz' : hz + ' Hz') + ' ' + fmt(values[i]) + ' dB',
    )
    .join(' · ');
  return (
    <figure className="peq-response">
      <svg
        viewBox="0 0 360 96"
        preserveAspectRatio="none"
        role="img"
        aria-label={'Equalizer response. ' + caption}
      >
        <path className="peq-grid" d="M0 48H360 M0 26.4H360 M0 69.6H360" />
        {anchors.map((hz) => (
          <path
            className="peq-grid"
            key={hz}
            d={'M' + (360 * Math.log(hz / 20)) / Math.log(top / 20) + ' 0v96'}
          />
        ))}
        <path className="peq-line" d={plot} />
      </svg>
      <figcaption>
        <span>20 Hz – {fmt(top / 1000)} kHz · ±24 dB</span>
        <span>{caption}</span>
      </figcaption>
    </figure>
  );
}
export function ParametricEqPanel({
  name,
  bands = empty,
  bypassed,
  rate,
  change,
}: {
  name: string;
  bands?: EqBand[];
  bypassed: boolean;
  rate: number;
  change: (bands: EqBand[]) => void;
}) {
  const [open, setOpen] = useState(false),
    [selection, select] = useState(0);
  const i = Math.min(selection, Math.max(0, bands.length - 1)),
    band = bands[i];
  const update = (patch: Partial<EqBand>) =>
    change(bands.map((b, index) => (index === i ? { ...b, ...patch } : b)));
  return (
    <details className="channel-parametric" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary aria-label={'Parametric EQ on ' + name}>
        Parametric EQ <small>{bands.length}/8</small>
      </summary>
      {open && (
        <div role="region" aria-label={'Parametric equalizer for ' + name}>
          <Response bands={bypassed ? empty : bands} rate={rate} />
          {bypassed && <p>Channel devices are bypassed.</p>}
          {band && (
            <label>
              Edit band
              <select
                aria-label="Edit EQ band"
                value={i}
                onChange={(e) => select(Number(e.target.value))}
              >
                {bands.map((b, index) => (
                  <option key={index} value={index}>
                    {index + 1} · {EQ_TYPES[b.type]} · {b.frequency} Hz
                    {b.enabled ? '' : ' · bypassed'}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            disabled={bands.length >= MAX_EQ_BANDS}
            onClick={() => {
              select(bands.length);
              change([...bands, { ...initialBand }]);
            }}
          >
            Add EQ band
          </button>
          {band ? (
            <fieldset>
              <legend>Band {i + 1}</legend>
              <label>
                Filter type
                <select
                  value={band.type}
                  onChange={(e) => update({ type: e.target.value as EqType })}
                >
                  {Object.entries(EQ_TYPES).map(([id, title]) => (
                    <option key={id} value={id}>
                      {title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="channel-switch">
                <input
                  type="checkbox"
                  checked={!band.enabled}
                  onChange={(e) => update({ enabled: !e.target.checked })}
                />
                Bypass band
              </label>
              <BandControl
                label="Frequency"
                unit="Hz"
                value={band.frequency}
                min={20}
                max={20000}
                step={1}
                logarithmic
                onChange={(frequency) => update({ frequency })}
              />
              {usesGain(band.type) && (
                <BandControl
                  label="Gain"
                  unit="dB"
                  value={band.gain}
                  min={-24}
                  max={24}
                  step={0.1}
                  onChange={(gain) => update({ gain })}
                />
              )}
              {usesQ(band.type) && (
                <BandControl
                  label="Q"
                  unit=""
                  value={band.q}
                  min={0.1}
                  max={24}
                  step={0.01}
                  logarithmic
                  onChange={(q) => update({ q })}
                />
              )}
              <button
                type="button"
                onClick={() => {
                  change(bands.filter((_, index) => index !== i));
                  select(Math.max(0, i - 1));
                }}
              >
                Remove selected band
              </button>
            </fieldset>
          ) : (
            <p>
              Add a bell band, choose a frequency and raise its gain to hear that part of the sound.
            </p>
          )}
        </div>
      )}
    </details>
  );
}
