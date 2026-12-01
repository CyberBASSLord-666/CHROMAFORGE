import { DuckingControl } from './DuckingControl';
import { newId } from '../model/types';
import { defaultRouting, directRoute, type StudioRouting, type TrackRoute } from './routing';
import type { StudioState } from './model';
import './routing.css';
import { ChannelStrip } from './ChannelStrip';
import { reportLearnAction } from '../learn/model';

function Level({
  label,
  value,
  set,
  max = 1,
}: {
  label: string;
  value: number;
  set: (v: number) => void;
  max?: number;
}) {
  return (
    <label className="bus-slider">
      <span>{label}</span>
      <output>{Math.round(value * 100)}%</output>
      <input
        aria-label={label}
        type="range"
        min="0"
        max={Math.round(max * 100)}
        step="1"
        value={Math.round(value * 100)}
        onChange={(e) => set(e.currentTarget.valueAsNumber / 100)}
      />
    </label>
  );
}
export function RoutingPanel({
  studio,
  change,
  sampleRate = 44100,
}: {
  studio: StudioState;
  change: (s: StudioState) => void;
  sampleRate?: number;
}) {
  const routing = studio.routing ?? defaultRouting;
  const update = (delta: Partial<StudioRouting>) =>
    change({ ...studio, routing: { ...routing, ...delta } });
  return (
    <details className="studio-buses">
      <summary>Groups and effect returns</summary>
      <div className="bus-panel">
        <fieldset>
          <legend>Performance crossfader</legend>
          <label className="bus-slider">
            <span>A ↔ B</span>
            <output>{Math.round((routing.crossfader ?? 0.5) * 100)}% B</output>
            <input
              aria-label="Performance crossfader"
              type="range"
              min="0"
              max="100"
              value={Math.round((routing.crossfader ?? 0.5) * 100)}
              onChange={(e) => update({ crossfader: e.currentTarget.valueAsNumber / 100 })}
              onDoubleClick={() => update({ crossfader: 0.5 })}
            />
          </label>
          <button type="button" onClick={() => update({ crossfader: 0.5 })}>
            Center crossfader
          </button>
          <p>Choose A or B in a track’s Routing and sends to fade between parts.</p>
        </fieldset>
        <fieldset>
          <legend>Shared effects</legend>
          <Level
            label="Echo return"
            value={routing.echoGain}
            max={1.5}
            set={(echoGain) => update({ echoGain })}
          />
          <Level
            label="Room return"
            value={routing.roomGain}
            max={1.5}
            set={(roomGain) => update({ roomGain })}
          />
          <label>
            Echo timing
            <select
              aria-label="Echo timing"
              value={routing.delayBeats}
              onChange={(e) => update({ delayBeats: +e.target.value })}
            >
              {[
                [0.125, '1/32'],
                [0.25, '1/16'],
                [0.5, '1/8'],
                [0.75, 'Dotted 1/8'],
                [1, '1/4'],
                [1.5, 'Dotted 1/4'],
                [2, '1/2'],
              ].map(([n, name]) => (
                <option key={n} value={n}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <Level
            label="Echo feedback"
            max={0.82}
            value={routing.feedback}
            set={(feedback) => update({ feedback })}
          />
          <ChannelStrip name="Echo return" value={routing.echoDevices} sampleRate={sampleRate}
            change={echoDevices => { update({ echoDevices }); reportLearnAction('return-devices-edited'); }} />
          <ChannelStrip name="Room return" value={routing.roomDevices} sampleRate={sampleRate}
            change={roomDevices => { update({ roomDevices }); reportLearnAction('return-devices-edited'); }} />
        </fieldset>
        <fieldset>
          <legend>Group buses</legend>
          {routing.groups.map((g) => (
            <div key={g.id} className="bus-group">
              <input
                aria-label={'Name of group ' + g.name}
                defaultValue={g.name}
                key={g.name}
                maxLength={96}
                onBlur={(e) => {
                  const name = e.target.value.trim();
                  if (name && name !== g.name)
                    update({
                      groups: routing.groups.map((x) => (x.id === g.id ? { ...x, name } : x)),
                    });
                  else e.target.value = g.name;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
              <DuckingControl
                group={g}
                groups={routing.groups}
                change={(duck) =>
                  update({
                    groups: routing.groups.map((x) => (x.id === g.id ? { ...x, duck } : x)),
                  })
                }
              />
              <Level
                label={'Group level for ' + g.name}
                max={1.5}
                value={g.gain}
                set={(gain) =>
                  update({
                    groups: routing.groups.map((x) => (x.id === g.id ? { ...x, gain } : x)),
                  })
                }
              />
              <ChannelStrip name={'Group ' + g.name} value={g.devices} sampleRate={sampleRate}
                change={devices => {
                  update({ groups: routing.groups.map(group => group.id === g.id ? { ...group, devices } : group) });
                  reportLearnAction('group-devices-edited');
                }} />
              <button
                type="button"
                aria-label={'Mute group ' + g.name}
                aria-pressed={g.mute}
                onClick={() =>
                  update({
                    groups: routing.groups.map((x) =>
                      x.id === g.id ? { ...x, mute: !g.mute } : x,
                    ),
                  })
                }
              >
                Mute
              </button>
              <button
                type="button"
                aria-label={'Remove group ' + g.name}
                onClick={() =>
                  change({
                    ...studio,
                    routing: {
                      ...routing,
                      groups: routing.groups
                        .filter((x) => x.id !== g.id)
                        .map((x) => (x.duck?.key === g.id ? { ...x, duck: undefined } : x)),
                    },
                    tracks: studio.tracks.map((t) =>
                      t.route?.group === g.id ? { ...t, route: { ...t.route, group: null } } : t,
                    ),
                  })
                }
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={routing.groups.length >= 8}
            onClick={() =>
              update({
                groups: [
                  ...routing.groups,
                  {
                    id: newId(),
                    name: Array.from({ length: 9 }, (_, i) => 'Group ' + (i + 1)).find(
                      (name) =>
                        !routing.groups.some(
                          (group) => group.name.toLowerCase() === name.toLowerCase(),
                        ),
                    )!,
                    gain: 1,
                    mute: false,
                  },
                ],
              })
            }
          >
            Add group
          </button>
        </fieldset>
      </div>
    </details>
  );
}
export function TrackRouting({
  name,
  value,
  routing,
  change,
}: {
  name: string;
  value?: TrackRoute;
  routing?: StudioRouting;
  change: (v: TrackRoute) => void;
}) {
  const route = value ?? directRoute;
  return (
    <details className="track-sends">
      <summary>Routing and sends</summary>
      <label>
        Crossfader assignment
        <select
          aria-label={'Crossfader side for ' + name}
          value={route.side ?? ''}
          onChange={(e) =>
            change({ ...route, side: (e.currentTarget.value || undefined) as TrackRoute['side'] })
          }
        >
          <option value="">Always on</option>
          <option value="A">A · left</option>
          <option value="B">B · right</option>
        </select>
      </label>
      <label>
        Output
        <select
          aria-label={'Output group for ' + name}
          value={route.group ?? ''}
          onChange={(e) => change({ ...route, group: e.target.value || null })}
        >
          <option value="">Studio master</option>
          {routing?.groups.map((g) => (
            <option value={g.id} key={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <Level
        label={'Echo send on ' + name}
        value={route.echo}
        set={(echo) => change({ ...route, echo })}
      />
      <Level
        label={'Room send on ' + name}
        value={route.room}
        set={(room) => change({ ...route, room })}
      />
    </details>
  );
}
