import { useState, useSyncExternalStore } from 'react';
import { ListMusic, Volume2 } from 'lucide-react';
import type { Instrument } from '../instrument';
import { ARP_ORDERS, type ArpSettings } from './settings';
import './arp.css';

const orderName = {
  up: 'Ascending',
  down: 'Descending',
  'up-down': 'Up / down',
  played: 'Played order',
};
export function ArpPanel({ instrument: i }: { instrument: Instrument }) {
  const a = i.arp;
  const state = useSyncExternalStore(a.subscribe, a.getSnapshot);
  const [error, setError] = useState('');
  const change = <K extends keyof ArpSettings>(k: K, value: ArpSettings[K]) =>
    a.configure({ ...a.getSettings(), [k]: value });
  async function audition() {
    try {
      setError('');
      if (i.audio.state !== 'running') await i.audio.start();
      a.audition();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Audition unavailable.');
    }
  }
  return (
    <section className="rack arp-rack" aria-label="Arpeggiator">
      <div className="rack-head">
        <h2>
          <ListMusic size={16} /> Arpeggiator
        </h2>
        <button
          className="arp-switch"
          role="switch"
          aria-label="Enable arpeggiator"
          aria-checked={state.enabled}
          onClick={() => {
            setError('');
            a.setEnabled(!state.enabled);
          }}
        >
          {state.enabled ? 'On' : 'Off'}
        </button>
        <button
          className="arp-audition"
          disabled={!state.enabled}
          aria-pressed={state.auditioning}
          onClick={() => void audition()}
          title="Hear the pattern on a C major seventh chord for two bars."
        >
          <Volume2 size={14} />
          {state.auditioning ? 'Stop audition' : 'Audition'}
        </button>
      </div>
      <div className="arp-settings">
        <label>
          Order
          <select
            aria-label="Arpeggio order"
            value={state.order}
            onChange={(e) => change('order', e.target.value as ArpSettings['order'])}
          >
            {ARP_ORDERS.map((v) => (
              <option value={v} key={v}>
                {orderName[v]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Division
          <select
            aria-label="Arpeggio division"
            value={state.division}
            onChange={(e) => change('division', e.target.value as ArpSettings['division'])}
          >
            <option value="1/8">1/8</option>
            <option value="1/16">1/16</option>
          </select>
        </label>
        <label>
          Octaves
          <select
            aria-label="Arpeggio octaves"
            value={state.octaves}
            onChange={(e) => change('octaves', +e.target.value as ArpSettings['octaves'])}
          >
            {[1, 2, 3].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label className="arp-gate">
          <span>
            Gate <output>{Math.round(state.gate * 100)}%</output>
          </span>
          <input
            type="range"
            aria-label="Arpeggio gate"
            min="10"
            max="95"
            step="1"
            value={Math.round(state.gate * 100)}
            onChange={(e) => change('gate', +e.target.value / 100)}
          />
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
