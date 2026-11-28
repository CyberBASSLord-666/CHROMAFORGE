import type { TimelineState } from './model';
import type { InputLane, InputLayout } from './inputRouting';

interface Props {
  count: number;
  notice?: string;
  layout: InputLayout;
  lanes: InputLane[];
  tracks: TimelineState['tracks'];
  onLayout: (v: InputLayout) => void;
  onLane: (index: number, change: Partial<InputLane>) => void;
  locked: boolean;
}
export function InputRouting({
  count,
  notice,
  layout,
  lanes,
  tracks,
  onLayout,
  onLane,
  locked,
}: Props) {
  return (
    <fieldset className="take-routing" disabled={locked}>
      <legend>Input routing</legend>
      <p>
        {notice ??
          (count === 1
            ? 'The browser delivered one input channel. This take records in mono.'
            : count + ' input channels delivered by the selected device.')}
      </p>
      {count > 1 && !notice && (
        <>
          <label>
            Recording layout
            <select value={layout} onChange={(e) => onLayout(e.target.value as InputLayout)}>
              <option value="single">One stereo take · inputs 1–2</option>
              <option value="mono">Separate mono tracks</option>
              {count > 2 && <option value="pairs">Stereo pairs</option>}
            </select>
          </label>
          {layout !== 'single' && (
            <div className="take-routes">
              {lanes.map((lane, i) => (
                <div key={lane.label}>
                  <label>
                    <input
                      type="checkbox"
                      aria-label={'Arm ' + lane.label}
                      checked={lane.armed}
                      onChange={(e) => onLane(i, { armed: e.target.checked })}
                    />{' '}
                    {lane.label}
                  </label>
                  <label>
                    Destination
                    <select
                      aria-label={'Destination for ' + lane.label}
                      value={lane.target ?? ''}
                      disabled={!lane.armed}
                      onChange={(e) => onLane(i, { target: e.target.value || null })}
                    >
                      <option value="">New track · {lane.label}</option>
                      {tracks.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}
