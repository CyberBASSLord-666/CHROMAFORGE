interface ChannelProbe {
  attackFrame: number;
  level: number;
  fundamental: number;
  otherPitch: number;
}

/** Measure two hard-panned, simultaneous notes from the WAV the musician downloaded. */
export function measureRackWav(wav: Buffer) {
  if (
    wav.toString('ascii', 0, 4) !== 'RIFF' ||
    wav.toString('ascii', 8, 12) !== 'WAVE' ||
    wav.readUInt16LE(20) !== 1 ||
    wav.readUInt16LE(22) !== 2 ||
    wav.readUInt16LE(34) !== 16
  )
    throw Error('Expected a stereo PCM16 recording.');
  const rate = wav.readUInt32LE(24),
    data = wav.indexOf('data', 36) + 8;
  const frames = wav.readUInt32LE(data - 4) / 4;
  if (!Number.isInteger(frames) || data < 44 || wav.length < data + 4 * frames)
    throw Error('Incomplete WAV data.');
  const window = Math.round(rate * 0.005);
  const sample = (i: number, ch: number) => wav.readInt16LE(data + i * 4 + ch * 2) / 32768;
  const channels = [0, 1].map((ch): ChannelProbe => {
    const power: number[] = [];
    for (let start = 0; start + window < frames; start += window) {
      let sum = 0;
      for (let i = start; i < start + window; i++) sum += sample(i, ch) ** 2;
      power.push(Math.sqrt(sum / window));
    }
    const ordered = [...power].sort((a, b) => a - b);
    const level = ordered[Math.floor(ordered.length * 0.9)];
    // Require a sustained onset so pre-roll, tape hiss or an isolated click cannot count.
    const threshold = Math.max(0.000015, level * 0.28);
    const attack = power.findIndex(
      (v, i) => v > threshold && power[i + 1] > threshold && power[i + 2] > threshold,
    );
    if (attack < 0)
      throw Error('No sustained attack on channel ' + (ch + 1) + ' of the recorded mix.');
    const attackFrame = attack * window;
    const start = attackFrame + Math.round(rate * 0.1),
      count = Math.min(Math.round(rate * 0.15), frames - start);
    if (count < rate * 0.1) throw Error('Recorded note is too short for pitch verification.');
    const amplitude = (hz: number) => {
      let re = 0,
        im = 0;
      for (let i = 0; i < count; i++) {
        const x = sample(i + start, ch),
          theta = (2 * Math.PI * hz * i) / rate;
        re += x * Math.cos(theta);
        im += x * Math.sin(theta);
      }
      return (2 * Math.hypot(re, im)) / count;
    };
    return {
      attackFrame,
      level,
      fundamental: amplitude(ch ? 440 : 220),
      otherPitch: amplitude(ch ? 220 : 440),
    };
  });
  return {
    rate,
    frames,
    channels,
    onsetDifferenceMs: (Math.abs(channels[0].attackFrame - channels[1].attackFrame) * 1000) / rate,
  };
}
