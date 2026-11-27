/** Header and interleaved stereo PCM payload assembled from transferred worklet buffers. */
export function encodeWav(chunks: ArrayBuffer[], sampleRate: number): Blob {
  const byteLength = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  if (byteLength === 0) throw new Error('The take was empty. Record again while audio is running.');
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  function label(offset: number, value: string) {
    [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  }
  label(0, 'RIFF');
  view.setUint32(4, byteLength + 36, true);
  label(8, 'WAVE');
  label(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  label(36, 'data');
  view.setUint32(40, byteLength, true);
  return new Blob([header, ...chunks], { type: 'audio/wav' });
}
