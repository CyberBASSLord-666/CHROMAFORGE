import { noteName } from '../editor/sequence';
import { recordedBankInfo } from '../model/recorded';

type Bank = NonNullable<ReturnType<typeof recordedBankInfo>>;

export function RecordedSourceInfo({ bank }: { bank: Bank }) {
  const roots = [...new Set(bank.zones.map((z) => z.root))].sort((a, b) => a - b);
  const layers = [...new Map(bank.zones.map((z) => [z.lowVelocity, z])).values()].sort(
    (a, b) => a.lowVelocity - b.lowVelocity,
  );
  const takes = new Set(bank.zones.flatMap((z) => z.files)).size;
  return (
    <div className="cf-recorded-info">
      <p>
        <strong>{bank.name}</strong> · {takes} recordings · {roots.length} recorded pitches (
        {noteName(roots[0])}–{noteName(roots[roots.length - 1])})
      </p>
      <details>
        <summary>Notes and velocity layers</summary>
        <p>Each key uses the nearest recorded pitch. How hard you play selects the attack.</p>
        <ul aria-label="MIDI velocity layers">
          {layers.map((z, index) => (
            <li key={z.lowVelocity}>
              {layers.length === 3 ? ['Soft', 'Medium', 'Hard'][index] : 'Layer ' + (index + 1)} ·{' '}
              {z.lowVelocity}–{z.highVelocity}
            </li>
          ))}
        </ul>
        {bank.zones.some((z) => z.files.length > 1) && (
          <p>Repeated notes cycle through different takes where available.</p>
        )}
      </details>
    </div>
  );
}
