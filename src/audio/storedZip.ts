export interface StoredEntry {
  name: string;
  data: Blob;
  crc: number;
}
const encoder = new TextEncoder();
/** Stored ZIP members keep WAV containers seekable. The Blob constructor
 * combines file-backed slices without making a contiguous multi-GB buffer. */
export function storedZip(entries: StoredEntry[], maxBytes: number, limitMessage: string) {
  const body: BlobPart[] = [],
    directory: BlobPart[] = [];
  let pos = 0,
    dirSize = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name),
      size = entry.data.size;
    const local = new Uint8Array(30 + name.length),
      l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, 0x0800, true);
    l.setUint16(12, 0x21, true);
    l.setUint32(14, entry.crc, true);
    l.setUint32(18, size, true);
    l.setUint32(22, size, true);
    l.setUint16(26, name.length, true);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length),
      c = new DataView(central.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    central.set(local.subarray(4, 28), 6);
    c.setUint32(42, pos, true);
    central.set(name, 46);
    body.push(local, entry.data);
    directory.push(central);
    pos += local.length + size;
    dirSize += central.length;
  }
  if (pos + dirSize + 22 > maxBytes) throw Error(limitMessage);
  const end = new Uint8Array(22),
    v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, entries.length, true);
  v.setUint16(10, entries.length, true);
  v.setUint32(12, dirSize, true);
  v.setUint32(16, pos, true);
  return new Blob([...body, ...directory, end], { type: 'application/zip' });
}
