/** One signed PCM16 code is 1/32768 of full scale on either side of zero. */
export function pcm16Code(value: number): number {
  return Math.max(-32768, Math.min(32767, Math.round(value * 32768)));
}

/** Interleaved stereo payloads. Float stems preserve headroom above digital full scale. */
export function encodeWav(
  chunks: (ArrayBuffer | Blob)[],
  sampleRate: number,
  format: 'pcm16' | 'float32' = 'pcm16',
): Blob {
  const byteLength = chunks.reduce(
    (total, chunk) => total + (chunk instanceof Blob ? chunk.size : chunk.byteLength),
    0,
  );
  if (byteLength === 0) throw new Error('The take was empty. Record again while audio is running.');
  const floating = format === 'float32',
    blockAlign = floating ? 8 : 4;
  const header = new ArrayBuffer(floating ? 58 : 44);
  if (byteLength > 0xffffffff - header.byteLength + 8 || byteLength % blockAlign)
    throw new Error('The audio exceeds the WAV container limit or has an incomplete frame.');
  const view = new DataView(header);
  function label(offset: number, value: string) {
    [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  }
  label(0, 'RIFF');
  view.setUint32(4, byteLength + header.byteLength - 8, true);
  label(8, 'WAVE');
  label(12, 'fmt ');
  view.setUint32(16, floating ? 18 : 16, true);
  view.setUint16(20, floating ? 3 : 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, floating ? 32 : 16, true);
  if (floating) {
    view.setUint16(36, 0, true);
    label(38, 'fact');
    view.setUint32(42, 4, true);
    view.setUint32(46, byteLength / blockAlign, true);
  }
  label(header.byteLength - 8, 'data');
  view.setUint32(header.byteLength - 4, byteLength, true);
  return new Blob([header, ...chunks], { type: 'audio/wav' });
}
