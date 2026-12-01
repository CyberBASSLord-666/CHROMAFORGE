import { ParametricEqPanel } from './ParametricEqPanel';
import { TrackEffectsPanel } from './TrackEffectsPanel';
import { useId } from 'react';
import { neutralChannel, type ChannelSettings } from './channelSettings';
import './channel-strip.css';

type Field = Exclude<keyof ChannelSettings, 'enabled' | 'compressor' | 'parametric' | 'effects'>;
type Spec = [Field, string, number, number, number, string];
const tone: Spec[] = [
  ['low', 'Low shelf · 160 Hz', -18, 18, 0.5, 'dB'],
  ['mid', 'Mid gain', -18, 18, 0.5, 'dB'],
  ['midHz', 'Mid frequency', 100, 12000, 10, 'Hz'],
  ['high', 'High shelf · 4.8 kHz', -18, 18, 0.5, 'dB'],
  ['width', 'Stereo width', 0, 200, 1, '%'],
];
const dynamics: Spec[] = [
  ['threshold', 'Threshold', -60, 0, 1, 'dB'],
  ['ratio', 'Ratio', 1, 20, 0.5, ':1'],
  ['attack', 'Attack', 1, 500, 1, 'ms'],
  ['release', 'Release', 10, 1000, 5, 'ms'],
  ['makeup', 'Makeup gain', -12, 12, 0.5, 'dB'],
];

export function ChannelStrip({
  name,
  value,
  sampleRate,
  change,
  isAutomated,
}: {
  name: string;
  sampleRate: number;
  value?: ChannelSettings;
  change: (v?: ChannelSettings) => void;
  isAutomated?: (effectId: string, key: string) => boolean;
}) {
  const id = useId(),
    state = value ?? neutralChannel;
  const sliders = (specs: Spec[]) =>
    specs.map(([key, label, min, max, step, unit]) => (
      <label className="channel-parameter" key={key} htmlFor={id + key}>
        <span>{label}</span>
        <output htmlFor={id + key}>
          {state[key]}
          {unit === ':1' ? '' : ' '}
          {unit}
        </output>
        <input
          id={id + key}
          aria-label={label + ' on ' + name}
          type="range"
          min={min}
          max={max}
          step={step}
          value={state[key]}
          onDoubleClick={() => change({ ...state, [key]: neutralChannel[key] })}
          onChange={(e) => change({ ...state, [key]: e.currentTarget.valueAsNumber })}
        />
      </label>
    ));
  return (
    <details className="channel-devices">
      <summary aria-label={'Channel devices for ' + name}>Channel devices</summary>
      <fieldset>
        <legend>EQ &amp; width</legend>
        {sliders(tone)}
      </fieldset>
      <ParametricEqPanel name={name} rate={sampleRate} bands={state.parametric} bypassed={!state.enabled}
        change={bands=>{
          const {parametric: _old, ...rest}=state;
          change(bands.length?{...rest,parametric:bands}:rest);
        }}/>
      <label className="channel-switch">
        <input
          type="checkbox"
          aria-label={'Compressor on ' + name}
          checked={state.compressor}
          onChange={(e) => change({ ...state, compressor: e.target.checked })}
        />{' '}
        Compressor
      </label>
      {state.compressor && (
        <fieldset>
          <legend>Dynamics</legend>
          {sliders(dynamics)}
        </fieldset>
      )}
      <TrackEffectsPanel name={name} effects={state.effects} bypassed={!state.enabled} isAutomated={isAutomated}
        change={effects => {
          const { effects: _old, ...rest } = state;
          change(effects.length ? { ...rest, effects } : rest);
        }} />
      <div className="studio-actions">
        <button
          type="button"
          aria-pressed={!state.enabled}
          aria-label={'Bypass channel devices on ' + name}
          onClick={() => change({ ...state, enabled: !state.enabled })}
        >
          Bypass
        </button>
        <button type="button" disabled={!value} onClick={() => change(undefined)}>
          Reset devices
        </button>
      </div>
    </details>
  );
}
