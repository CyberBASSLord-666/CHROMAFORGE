export type WavPrecision = 'pcm16' | 'pcm24' | 'float32';

export function wavFrameBytes(format: WavPrecision): number {
  return format === 'float32' ? 8 : format === 'pcm24' ? 6 : 4;
}

/** One signed PCM16 code is 1/32768 of full scale on either side of zero. */
export function pcm16Code(value: number): number {
  return Math.max(-32768, Math.min(32767, Math.round(value * 32768)));
}

export function pcm24Code(value: number): number {
  return Math.max(-8388608, Math.min(8388607, Math.round(value * 8388608)));
}

/** Packed two's-complement PCM, three little-endian bytes per channel sample. */
export function writePcm24(bytes: Uint8Array, offset: number, value: number): void {
  const code = pcm24Code(value);
  bytes[offset] = code;
  bytes[offset + 1] = code >> 8;
  bytes[offset + 2] = code >> 16;
}

/** Interleaved stereo payloads. Float files preserve headroom above digital full scale. */
export function encodeWav(
  chunks: (ArrayBuffer | Blob)[],
  sampleRate: number,
  format: WavPrecision = 'pcm16',
): Blob {
  const byteLength = chunks.reduce(
    (total, chunk) => total + (chunk instanceof Blob ? chunk.size : chunk.byteLength),
    0,
  );
  if (byteLength === 0) throw new Error('The take was empty. Record again while audio is running.');
  const floating = format === 'float32',
    blockAlign = wavFrameBytes(format);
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
  view.setUint16(34, (blockAlign / 2) * 8, true);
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
