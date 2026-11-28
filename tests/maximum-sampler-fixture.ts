import type { UserSample, UserInstrument } from '../src/model/userInstrument';
export function maximumSamplerFixture() {
  const sampleRate = 48000,
    count = 32,
    frames = 65536;
  const samples: UserSample[] = Array.from({ length: count }, (_, n) => {
    const data = Buffer.alloc(frames * 2);
    const hz = 180 + n * 20;
    for (let i = 0; i < frames; i++)
      data.writeInt16LE(Math.round(14000 * Math.sin((2 * Math.PI * hz * i) / sampleRate)), 2 * i);
    return {
      id: 'sample-' + n,
      name: 'Sample ' + n,
      rate: sampleRate,
      frames,
      pcm: data.toString('base64'),
    };
  });
  const input: UserInstrument = {
    name: 'Budget benchmark',
    samples,
    zones: Array.from({ length: 64 }, (_, i) => ({
      root: 36 + Math.floor(i / 8) * 7,
      lowKey: 0,
      highKey: 127,
      lowVelocity: (i % 8) * 16 + 1,
      highVelocity: Math.min(127, ((i % 8) + 1) * 16),
      sampleIds: ['sample-' + (i % 32), 'sample-' + ((i + 1) % 32)],
    })),
  };
  return { input, sampleRate, count, frames };
}
