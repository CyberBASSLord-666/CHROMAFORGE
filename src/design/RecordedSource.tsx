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
        <p>
          {bank.category === 'User'
            ? 'A key and velocity must fall inside a zone. Each playback layer sounds its closest matching root. Layers with matching zones sound together.'
            : 'Each key uses the nearest recorded pitch. How hard you play selects the attack.'}
        </p>
        {bank.category === 'User' ? (
          <ul aria-label="User instrument zones">
            {bank.zones.map((z, i) => (
              <li key={i}>
                Zone {i + 1} · layer {z.layer ?? 1} · root {noteName(z.root)} · keys {noteName(z.lowKey ?? 0)}–
                {noteName(z.highKey ?? 127)} · velocity {z.lowVelocity}–{z.highVelocity}
              </li>
            ))}
          </ul>
        ) : (
          <ul aria-label="MIDI velocity layers">
            {layers.map((z, index) => (
              <li key={z.lowVelocity}>
                {bank.category !== 'User' && layers.length === 3
                  ? ['Soft', 'Medium', 'Hard'][index]
                  : 'Layer ' + (index + 1)}{' '}
                · {z.lowVelocity}–{z.highVelocity}
              </li>
            ))}
          </ul>
        )}
        {bank.zones.some((z) => z.files.length > 1) && (
          <p>Repeated notes cycle through different takes where available.</p>
        )}
      </details>
    </div>
  );
}
