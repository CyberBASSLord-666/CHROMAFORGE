import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  CONTROL_LABELS,
  CONTROL_TARGETS,
  FACTORY_PRESETS,
  MACROS,
  PARAM_RANGES,
  SOUND_TARGETS,
  WAVES,
  OSCILLATOR_WAVES,
  STRING_EXCITERS,
  optionalSoundDefault,
  getControl,
  isControlTarget,
  setControl,
} from '../model';
import type { ControlTarget, Macro, MacroMapping, Patch, VisualConfig } from '../model/types';
import { reportLearnAction } from '../learn/model';
import { applyFmVoicing, FM_VOICINGS } from './fm';
import { WavetablePanel } from './WavetablePanel';
import { Fm4Panel } from './Fm4Panel';
import { TuningEditor } from './TuningEditor';
import { ParameterValue } from './ParameterValue';
import { recordedBankInfo, RECORDED_BANKS } from '../model/recorded';
import { RecordedSourceInfo } from './RecordedSource';
import { SampleInstrumentEditor, type AuditionSampleNote } from './SampleInstrumentEditor';
import { changeInstrumentSource, recordedControl } from '../model/recordedPatch';
import './design.css';

const DESIGN_SECTIONS = [
  'Oscillators',
  'Tuning',
  'Envelopes',
  'Modulation',
  'Effects',
  'Mappings',
  'Color',
] as const;
type Section = (typeof DESIGN_SECTIONS)[number];
type NumericKey = keyof typeof PARAM_RANGES;
type NumberUnit = 's' | 'Hz' | '%' | 'st' | 'ct' | 'Q' | 'beats' | '×' | 'rad' | 'dB';
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const divisions: [string, number][] = [
  ['1/32', 0.125],
  ['1/16', 0.25],
  ['1/8 triplet', 1 / 3],
  ['1/8', 0.5],
  ['Dotted 1/8', 0.75],
  ['1/4', 1],
  ['Dotted 1/4', 1.5],
  ['1/2', 2],
  ['1 bar', 4],
  ['2 bars', 8],
  ['4 bars', 16],
];

function readable(value: number, unit: NumberUnit): string {
  if (unit === '%') return Math.round(value * 100) + '%';
  if (unit === 's')
    return value < 1 ? Math.round(value * 1000) + ' ms' : Number(value.toFixed(2)) + ' s';
  if (unit === 'Hz')
    return value >= 1000
      ? Number((value / 1000).toFixed(2)) + ' kHz'
      : Number(value.toFixed(value < 10 ? 2 : 0)) + ' Hz';
  return Number(value.toFixed(2)) + ' ' + unit;
}
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="cd-group">
      <legend>{title}</legend>
      {children}
    </fieldset>
  );
}
function Pick<T extends string>({
  label,
  value,
  options,
  onChange,
  names,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
  names?: Partial<Record<T, string>>;
}) {
  return (
    <label className="cd-pick">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {names?.[o] ?? o}
          </option>
        ))}
      </select>
    </label>
  );
}
function EnvelopePlot({ a, d, s, r }: { a: number; d: number; s: number; r: number }) {
  const total = a + d + r + 0.6,
    x = (t: number) => 6 + (288 * t) / total,
    y = 49 - 43 * s;
  const points =
    '6,49 ' + x(a) + ',6 ' + x(a + d) + ',' + y + ' ' + x(a + d + 0.6) + ',' + y + ' 294,49';
  return (
    <svg viewBox="0 0 300 54" className="cd-envelope" preserveAspectRatio="none" aria-hidden="true">
      <path d="M6 49 H294" stroke="currentColor" opacity=".22" />
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
export interface SoundDesignerProps {
  patch: Patch;
  onChange: (patch: Patch) => void;
  onControl?: (target: ControlTarget, value: number) => void;
  defaults?: Patch;
  section?: Section;
  auditionSample?: AuditionSampleNote;
  stopSampleAudition?: () => void;
}
export function SoundDesigner({
  patch: p,
  defaults,
  onControl,
  onChange,
  auditionSample,
  stopSampleAudition,
  section,
}: SoundDesignerProps) {
  const [tab, setTab] = useState<Section>(section ?? 'Oscillators');
  const uid = useId();
  const bank = recordedBankInfo(p.recordedBank, p.userInstrument);
  useEffect(() => {
    if (section) setTab(section);
  }, [section]);
  const change = <K extends keyof Patch>(k: K, v: Patch[K]) => {
    const next = { ...p, [k]: v };
    if (isControlTarget(k) && typeof v === 'number') {
      const value = getControl(next, k);
      if (onControl) onControl(k, value);
      else onChange(setControl(p, k, value));
    } else {
      onChange(next);
    }
    if (v !== p[k] && ['attack', 'decay', 'sustain', 'release'].includes(k))
      reportLearnAction('envelope-edited');
  };
  const visual = <K extends keyof VisualConfig>(k: K, v: VisualConfig[K]) =>
    change('visual', { ...p.visual, [k]: v });
  const field = (key: NumericKey, label: string, unit: NumberUnit = '%', log = false) => {
    const [min, max] = PARAM_RANGES[key],
      id = uid + '-' + key,
      val = p[key] ?? optionalSoundDefault(key),
      def =
        (defaults ?? FACTORY_PRESETS.find((f) => f.id === p.id) ?? FACTORY_PRESETS[0])[key] ??
        optionalSoundDefault(key);
    const toRaw = (x: number) => (log ? min * (max / min) ** x : x);
    const step = log || max <= 1.5 ? 0.001 : unit === 'st' ? 1 : max <= 50 ? 0.01 : 1;
    return (
      <div className="cd-field" key={key}>
        <div>
          <label htmlFor={id}>{label}</label>
          <ParameterValue
            label={label}
            unit={unit}
            value={val}
            min={min}
            max={max}
            text={readable(val, unit)}
            reset={def}
            change={(v) => change(key, v)}
          />
        </div>
        <input
          id={id}
          type="range"
          min={log ? 0 : min}
          max={log ? 1 : max}
          step={step}
          value={log ? Math.log(val / min) / Math.log(max / min) : val}
          aria-valuetext={readable(val, unit)}
          title={
            label +
            ' · Arrow keys for fine adjustment. Double-click or press Home with Alt to reset.'
          }
          onDoubleClick={() => change(key, def)}
          onKeyDown={(e) => {
            if (e.altKey && e.key === 'Home') {
              e.preventDefault();
              change(key, def);
            }
          }}
          onChange={(e) => change(key, Math.max(min, Math.min(max, toRaw(Number(e.target.value)))))}
        />
      </div>
    );
  };
  const division = (key: 'lfoDivision' | 'delayDivision', label: string) => (
    <label className="cd-pick">
      <span>{label}</span>
      <select value={p[key]} onChange={(e) => change(key, Number(e.target.value))}>
        {!divisions.some((d) => d[1] === p[key]) && <option value={p[key]}>{p[key]} beats</option>}
        {divisions
          .filter(([, n]) => key === 'lfoDivision' || n <= 4)
          .map(([name, n]) => (
            <option value={n} key={n}>
              {name}
            </option>
          ))}
      </select>
    </label>
  );
  const remap = (macro: Macro, assignment: Partial<MacroMapping>) => {
    const m = { ...p.mappings[macro], ...assignment };
    const mapped =
      m.max === m.min
        ? p[macro]
        : Math.max(0, Math.min(1, (getControl(p, m.target) - m.min) / (m.max - m.min)));
    onChange({ ...p, [macro]: mapped, mappings: { ...p.mappings, [macro]: m } });
  };
  return (
    <div className="cd-designer">
      <div className="cd-tabs" aria-label="Sound design sections">
        {DESIGN_SECTIONS.map((t) => (
          <button key={t} type="button" aria-pressed={t === tab} onClick={() => setTab(t)}>
            {t === 'Oscillators' && bank ? 'Sound source' : t}
          </button>
        ))}
      </div>
      <div className="cd-grid">
        {tab === 'Oscillators' && (
          <>
            <Group title="Instrument source">
              <label className="cd-pick">
                <span>Sound source</span>
                <select
                  value={p.recordedBank ?? ''}
                  onChange={(e) => {
                    onChange(changeInstrumentSource(p, e.target.value));
                    if (e.target.value === 'steel-session')
                      reportLearnAction('recorded-bank-selected');
                  }}
                >
                  <option value="">Synth oscillators</option>
                  {p.userInstrument && <option value={p.recordedBank}>{p.userInstrument.name}</option>}
                  {RECORDED_BANKS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              {bank && <RecordedSourceInfo bank={bank} />}
              <SampleInstrumentEditor
                patch={p}
                apply={onChange}
                audition={auditionSample}
                stopAudition={stopSampleAudition}
              />
            </Group>
            {!bank && (
              <>
                <Group title="Oscillator A">
                  <Pick
                    label="Wave shape"
                    options={OSCILLATOR_WAVES}
                    names={{
                      fm: 'Two-operator FM',
                      fm4: 'Four-operator FM',
                      wavetable: 'Wavetable',
                      string: 'Modeled string',
                    }}
                    value={p.osc1}
                    onChange={(v) => change('osc1', v)}
                  />
                  {field('tune1', 'Tuning', 'st')}
                </Group>
                <Group title="Oscillator B">
                  <Pick
                    label="Wave shape"
                    options={OSCILLATOR_WAVES}
                    names={{
                      fm: 'Two-operator FM',
                      fm4: 'Four-operator FM',
                      wavetable: 'Wavetable',
                      string: 'Modeled string',
                    }}
                    value={p.osc2}
                    onChange={(v) => change('osc2', v)}
                  />
                  {field('tune2', 'Tuning', 'st')}
                  {field('detune', 'Fine detune', 'ct')}
                </Group>
                {(p.osc1 === 'wavetable' || p.osc2 === 'wavetable') && (
                  <WavetablePanel
                    key={p.id}
                    patch={p}
                    onChange={onChange}
                    position={field('wavePosition', 'Position')}
                  />
                )}
                {(p.osc1 === 'string' || p.osc2 === 'string') && (
                  <Group title="Modeled string">
                    <Pick
                      label="Excitation"
                      options={STRING_EXCITERS}
                      value={p.stringExciter ?? 'finger'}
                      names={{ finger: 'Finger pluck', pick: 'Plectrum', hammer: 'Felt hammer' }}
                      onChange={(v) => change('stringExciter', v)}
                    />
                    {field('stringPosition', 'Strike position')}
                    {field('stringDamping', 'String damping')}
                    {field('stringDecay', 'Natural decay', 's', true)}
                    {field('stringSympathy', 'Sympathetic resonance')}
                    <p>
                      Strike position sets the next attack. Natural decay is the time a held string
                      takes to fall 60 dB. The amp envelope shapes its key release.
                    </p>
                  </Group>
                )}
                {(p.osc1 === 'fm' || p.osc2 === 'fm') && (
                  <Group title="Two-operator FM">
                    {field('fmRatio', 'Modulator / carrier', '×')}
                    {field('fmIndex', 'FM index', 'rad')}
                    {field('fmDecay', 'Index decay · 0 = steady', 's')}
                    <p>
                      Ratio sets the modulator frequency relative to the played note. Index sets the
                      strength of the sidebands.
                    </p>
                    <div className="cd-fm-voicings" aria-label="FM starting sounds">
                      {FM_VOICINGS.map(({ name, values }) => (
                        <button
                          type="button"
                          key={name}
                          aria-pressed={Object.entries(values).every(
                            ([k, v]) => p[k as keyof Patch] === v,
                          )}
                          title={'Apply the ' + name + ' oscillators, envelope, filter and effects'}
                          onClick={() => {
                            onChange(applyFmVoicing(p, values));
                            reportLearnAction('fm-voiced');
                          }}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                  </Group>
                )}
                {(p.osc1 === 'fm4' || p.osc2 === 'fm4') && <Fm4Panel patch={p} onChange={onChange} />}
                <Group title="Source mix">
                  {field('mix', 'Blend A → B')}
                  {field('sub', 'Sub oscillator')}
                  {field('noise', 'Noise')}
                </Group>
              </>
            )}
            <Group title="Voice behavior">
              <Pick
                label="Voice mode"
                value={p.mode}
                options={['poly', 'mono']}
                names={{ poly: 'Polyphonic', mono: 'Mono / legato' }}
                onChange={(v) => change('mode', v)}
              />
              {field('glide', 'Legato glide', 's')}
              {field('velocitySensitivity', 'Velocity sensitivity')}
              {field('bendRange', 'Pitch bend range', 'st')}
            </Group>
          </>
        )}
        {tab === 'Tuning' && <TuningEditor key={p.id} patch={p} onChange={onChange} />}
        {tab === 'Envelopes' && (
          <>
            <Group title="Amplitude envelope">
              <EnvelopePlot a={p.attack} d={p.decay} s={p.sustain} r={p.release} />
              {field('attack', 'Attack', 's', true)}
              {field('decay', 'Decay', 's', true)}
              {field('sustain', 'Sustain')}
              {field('release', 'Release', 's', true)}
            </Group>
            <Group title="Filter envelope">
              <EnvelopePlot
                a={p.filterAttack}
                d={p.filterDecay}
                s={p.filterSustain}
                r={p.filterRelease}
              />
              {field('filterAttack', 'Filter attack', 's', true)}
              {field('filterDecay', 'Filter decay', 's', true)}
              {field('filterSustain', 'Filter sustain')}
              {field('filterRelease', 'Filter release', 's', true)}
            </Group>
            <Group title="Resonant filter">
              <Pick
                label="Filter mode"
                value={p.filterType}
                options={['lowpass', 'bandpass', 'highpass']}
                onChange={(v) => change('filterType', v)}
              />
              {field('cutoff', 'Cutoff frequency', 'Hz', true)}
              {field('resonance', 'Resonance', 'Q')}
              {field('filterAmount', 'Envelope depth')}
            </Group>
          </>
        )}
        {tab === 'Modulation' && (
          <>
            <Group title="Low frequency oscillator">
              <Pick
                label="Wave shape"
                options={WAVES}
                value={p.lfoShape}
                onChange={(v) => change('lfoShape', v)}
              />
              <Pick
                label="Destination"
                options={
                  bank ? ['pitch', 'cutoff', 'amp'] : ['pitch', 'cutoff', 'amp', 'wavePosition']
                }
                value={p.lfoTarget}
                names={{
                  pitch: bank ? 'Playback pitch' : 'Oscillator pitch',
                  cutoff: 'Filter cutoff',
                  amp: 'Amplitude',
                  wavePosition: 'Wavetable position',
                }}
                onChange={(v) => change('lfoTarget', v)}
              />
              {field('lfoDepth', 'Modulation depth')}
            </Group>
            <Group title="LFO clock">
              <label className="cd-check">
                <input
                  type="checkbox"
                  checked={p.lfoSync}
                  onChange={(e) => change('lfoSync', e.target.checked)}
                />
                Sync LFO to tempo
              </label>
              {p.lfoSync
                ? division('lfoDivision', 'Cycle length')
                : field('lfoRate', 'Free-running rate', 'Hz', true)}
            </Group>
          </>
        )}
        {tab === 'Effects' && (
          <>
            <Group title="Drive & modulation">
              {field('drive', 'Drive amount')}
              {field('chorus', 'Chorus mix')}
            </Group>
            <Group title="Tempo delay">
              {division('delayDivision', 'Echo spacing')}
              {field('delay', 'Delay send')}
              {field('feedback', 'Feedback')}
            </Group>
            <Group title="Space & output">
              {field('reverb', 'Reverb send')}
              {field('volume', 'Synth level')}
              {field('trimDb', 'Patch trim', 'dB')}
            </Group>
          </>
        )}
        {tab === 'Mappings' && (
          <>
            {MACROS.map((m) => (
              <Group key={m} title={CONTROL_LABELS[m]}>
                <Pick
                  label="Destination"
                  options={bank ? SOUND_TARGETS.filter(recordedControl) : SOUND_TARGETS}
                  names={CONTROL_LABELS}
                  value={p.mappings[m].target}
                  onChange={(v) => remap(m, { target: v })}
                />
                <div className="cd-limits">
                  {(['min', 'max'] as const).map((k) => (
                    <label key={k}>
                      {k === 'min' ? 'Start' : 'End'} %{' '}
                      <input
                        aria-label={m + ' ' + k + ' percentage'}
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        value={Math.round(100 * p.mappings[m][k])}
                        onChange={(e) => {
                          if (e.target.value !== '')
                            remap(m, {
                              [k]: Math.min(100, Math.max(0, Number(e.target.value))) / 100,
                            });
                        }}
                      />
                    </label>
                  ))}
                </div>
              </Group>
            ))}
            <Group title="Touch surface">
              <Pick
                label="Horizontal axis"
                options={CONTROL_TARGETS.filter(
                  (target) => target !== p.visual.yTarget && (!bank || recordedControl(target)),
                )}
                names={CONTROL_LABELS}
                value={p.visual.xTarget}
                onChange={(v) => visual('xTarget', v)}
              />
              <Pick
                label="Vertical axis"
                options={CONTROL_TARGETS.filter(
                  (target) => target !== p.visual.xTarget && (!bank || recordedControl(target)),
                )}
                names={CONTROL_LABELS}
                value={p.visual.yTarget}
                onChange={(v) => visual('yTarget', v)}
              />
            </Group>
          </>
        )}
        {tab === 'Color' && (
          <>
            <Group title="Spectral field">
              <Pick
                label="Palette"
                options={['spectrum', 'aurora', 'ember']}
                value={p.visual.palette}
                onChange={(v) => visual('palette', v)}
              />
              <div className="cd-field">
                <div>
                  <label htmlFor={uid + '-hue'}>Palette rotation</label>
                  <output>{p.visual.hueOffset}°</output>
                </div>
                <input
                  id={uid + '-hue'}
                  type="range"
                  min="0"
                  max="360"
                  value={p.visual.hueOffset}
                  onChange={(e) => visual('hueOffset', Number(e.target.value))}
                />
              </div>
            </Group>
            <Group title="Display">
              <Pick
                label="Visual quality"
                options={['low', 'medium', 'high']}
                value={p.visual.quality}
                onChange={(v) => visual('quality', v)}
              />
              <label className="cd-check">
                <input
                  type="checkbox"
                  checked={p.visual.reducedMotion}
                  onChange={(e) => visual('reducedMotion', e.target.checked)}
                />
                Reduce field motion
              </label>
            </Group>
            <fieldset className="cd-group cd-wide">
              <legend>Pitch-class hues</legend>
              <div className="cd-colors">
                {p.visual.pitchHues.map((h, i) => (
                  <label key={i}>
                    <span style={{ borderColor: 'hsl(' + h + ' 85% 60%)' }}>{NOTE_NAMES[i]}</span>
                    <input
                      type="number"
                      min={0}
                      max={360}
                      step={1}
                      aria-label={NOTE_NAMES[i] + ' base hue in degrees'}
                      value={h}
                      onChange={(e) => {
                        if (e.target.value !== '')
                          visual(
                            'pitchHues',
                            p.visual.pitchHues.map((old, j) =>
                              i === j ? Math.max(0, Math.min(360, Number(e.target.value))) : old,
                            ),
                          );
                      }}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        )}
      </div>
    </div>
  );
}

export { PresetManager, type PresetManagerProps } from './PresetBrowser';
