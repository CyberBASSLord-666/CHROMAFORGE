import { defaultDuck, type MixGroup, type DuckSettings } from './routing';
export function DuckingControl({
  group,
  groups,
  change,
}: {
  group: MixGroup;
  groups: MixGroup[];
  change: (s: DuckSettings | undefined) => void;
}) {
  const duck = group.duck;
  return (
    <details className="group-duck">
      <summary>Sidechain compression</summary>
      <label>
        Key signal
        <select
          aria-label={'Sidechain source for ' + group.name}
          value={duck?.key ?? ''}
          onChange={(e) =>
            change(e.target.value ? { ...(duck ?? defaultDuck), key: e.target.value } : undefined)
          }
        >
          <option value="">Off</option>
          {groups
            .filter((g) => g.id !== group.id)
            .map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
        </select>
      </label>
      {duck ? (
        (
          [
            ['threshold', 'Threshold', 'dB', -60, 0, 1],
            ['ratio', 'Ratio', ':1', 1, 20, 0.1],
            ['attack', 'Attack', 'ms', 0.2, 100, 0.2],
            ['release', 'Release', 'ms', 10, 1200, 1],
          ] as const
        ).map(([key, label, unit, min, max, step]) => (
          <label className="bus-slider" key={key}>
            <span>{label}</span>
            <output>
              {duck[key]} {unit}
            </output>
            <input
              type="range"
              aria-label={label + ' on ' + group.name}
              min={min}
              max={max}
              step={step}
              value={duck[key]}
              onChange={(e) => change({ ...duck, [key]: e.currentTarget.valueAsNumber })}
            />
          </label>
        ))
      ) : (
        <p>
          Use a second group as the trigger. A kick can turn down a sustained bass or pad each time
          it plays.
        </p>
      )}
    </details>
  );
}
