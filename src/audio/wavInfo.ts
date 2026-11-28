// Read RIFF headers without materializing the recording. Chunk payloads may be large.
export async function readWavLayout(blob: Blob) {
  if (blob.size < 44 || blob.size > 0xffffffff + 8) return null;
  const header = new DataView(await blob.slice(0, 12).arrayBuffer());
  if (
    header.getUint32(0) !== 0x52494646 ||
    header.getUint32(8) !== 0x57415645 ||
    header.getUint32(4, true) !== blob.size - 8
  )
    return null;

  let offset = 12,
    blockAlign = 0,
    dataSize = 0,
    dataOffset = 0;
  let details: { rate: number; bits: number; channels: number; format: number; subFormat?: number } | undefined;
  for (let chunks = 0; chunks < 128 && offset + 8 <= blob.size; chunks++) {
    const view = new DataView(await blob.slice(offset, offset + 24).arrayBuffer());
    const kind = view.getUint32(0),
      size = view.getUint32(4, true),
      payload = offset + 8;
    offset = payload + size + (size & 1);
    if (offset > blob.size) return null;
    if (kind === 0x666d7420) {
      if (size < 16) return null;
      const format = view.getUint16(8, true),
        channels = view.getUint16(10, true);
      const rate = view.getUint32(12, true),
        bits = view.getUint16(22, true);
      blockAlign = view.getUint16(20, true);
      if (
        ![1, 3, 0xfffe].includes(format) ||
        !channels ||
        !rate ||
        !bits ||
        blockAlign !== channels * Math.ceil(bits / 8) ||
        view.getUint32(16, true) !== rate * blockAlign
      )
        return null;
      details = { rate, bits, channels, format };
      if (format === 0xfffe && size >= 40) {
        const ext = new DataView(await blob.slice(payload + 16, payload + 40).arrayBuffer());
        const cbSize = ext.getUint16(0, true), validBits = ext.getUint16(2, true);
        const subFormat = ext.getUint32(8, true);
        // RIFF encodes the GUID fields as little endian followed by its network-order suffix.
        if (cbSize >= 22 && cbSize + 18 <= size && validBits > 0 && validBits <= bits &&
            ext.getUint32(12, true) === 0x00100000 &&
            ext.getUint32(16) === 0x800000aa && ext.getUint32(20) === 0x00389b71 &&
            (subFormat === 1 || (subFormat === 3 && validBits === bits))) details.subFormat = subFormat;
      }
    } else if (kind === 0x64617461) {
      dataOffset = payload;
      dataSize = size;
    }
    if (details && blockAlign && dataSize) {
      if (dataSize % blockAlign) return null;
      return {
        ...details,
        seconds: dataSize / blockAlign / details.rate,
        dataOffset,
        dataSize,
        blockAlign,
      };
    }
  }
  return null;
}

export async function readWavMetadata(blob: Blob) {
  const layout = await readWavLayout(blob);
  if (!layout) return null;
  const { rate, bits, channels, format, seconds } = layout;
  return { rate, bits, channels, format, seconds };
}
