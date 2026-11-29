import { useId } from 'react';

export function TempoRampField({
  initial,
  min,
  max,
}: {
  initial?: number;
  min: number;
  max: number;
}) {
  const hint = useId();
  return (
    <label>
      Ramp end BPM
      <input
        aria-label="Ramp end BPM"
        aria-describedby={hint}
        type="number"
        name="rampTo"
        min={min}
        max={max}
        step="any"
        defaultValue={initial ?? ''}
        placeholder="Hold tempo"
      />
      <small id={hint}>Leave blank to hold. A ramp reaches this speed at the next marker.</small>
    </label>
  );
}
