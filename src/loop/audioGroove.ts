import { openWavBlob } from '../timeline/assets';

export type Attack = { second: number; level: number };

/** Detect percussive attacks from short multichannel peak windows, then read accent levels
 * from their first 30 ms. Looking ahead avoids marking the decay as a second strike. */
export function grooveAttacks(envelope: readonly number[], secondsPerWindow: number): Attack[] {
  let maximum = 0;
  for (const level of envelope) maximum = Math.max(maximum, level);
  if (maximum < 0.0005) return [];
  const attacks: Attack[] = [];
  const floor = maximum * 0.035;
  let previous = 0;
  for (let i = 0; i < envelope.length; i++) {
    const level = envelope[i],
      delta = level - previous;
    if (
      level > floor &&
      delta > Math.max(floor * 0.6, previous * 0.45) &&
      (!attacks.length || i * secondsPerWindow - attacks.at(-1)!.second >= 0.045)
    ) {
      let peak = level;
      for (let j = i + 1; j < Math.min(i + 7, envelope.length); j++)
        peak = Math.max(peak, envelope[j]);
      attacks.push({ second: i * secondsPerWindow, level: Math.min(1, peak / maximum) });
    }
    previous = Math.max(level, previous * 0.79);
  }
  return attacks;
}
export async function readGrooveAttacks(file: Blob) {
  if (file.size > 64 * 1024 * 1024) throw Error('Choose a drum loop under 64 MiB.');
  const reader = await openWavBlob(file);
  if (reader.frames > reader.sampleRate * 120) throw Error('Choose up to two minutes of audio.');
  const hop = Math.max(1, Math.round(reader.sampleRate * 0.005)),
    envelope: number[] = [];
  for (let offset = 0; offset < reader.frames; offset += hop * 128) {
    const channels = await reader.readFrames(offset, Math.min(hop * 128, reader.frames - offset));
    for (let i = 0; i < channels[0].length; i += hop) {
      let peak = 0;
      for (const channel of channels)
        for (let j = i; j < Math.min(i + hop, channel.length); j++)
          peak = Math.max(peak, Math.abs(channel[j]));
      envelope.push(peak);
    }
  }
  const attacks = grooveAttacks(envelope, hop / reader.sampleRate);
  if (attacks.length < 2)
    throw Error(
      'Could not find two distinct attacks. Choose a rhythmic recording with clear drum hits.',
    );
  return attacks;
}
