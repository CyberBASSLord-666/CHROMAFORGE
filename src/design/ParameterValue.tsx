import { useRef, useState } from 'react';
interface Props {
  label: string;
  text: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  reset: number;
  change: (value: number) => void;
}
export function ParameterValue({ label, text, unit, value, min, max, reset, change }: Props) {
  const [open, setOpen] = useState(false),
    trigger = useRef<HTMLButtonElement>(null);
  const factor = unit === '%' ? 100 : 1;
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  return (
    <div className="cd-value">
      <button
        ref={trigger}
        className="cd-value-readout"
        title={'Enter exact ' + label.toLowerCase()}
        aria-label={'Edit ' + label + ' value'}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {text}
      </button>
      {open && (
        <form
          className="cd-exact"
          aria-label={label + ' precision editor'}
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(new FormData(e.currentTarget).get('value')) / factor;
            if (Number.isFinite(n) && n >= min && n <= max) {
              change(n);
              close();
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        >
          <label>
            {label} ({unit})
            <input
              autoFocus
              name="value"
              type="number"
              step="any"
              min={min * factor}
              max={max * factor}
              required
              defaultValue={Number((value * factor).toPrecision(12))}
            />
          </label>
          <button type="submit">Apply</button>
          <button
            type="button"
            onClick={() => {
              change(reset);
              close();
            }}
          >
            Reset
          </button>
          <button type="button" onClick={close}>
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}
