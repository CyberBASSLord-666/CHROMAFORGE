import {
  exportProject,
  parseProject,
  MAX_PROJECT_BYTES,
  type Project,
} from '../model/project';
import {
  inspectTimelineAudio,
  persistAudioBatch,
  sameAudio,
  storedAudio,
  type PreparedAudio,
} from './assets';
import { crc32, crcUpdate, Sha256 } from './digest';

export interface PackageTransferOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}
// Reserve the last two percent for assembling the Blob or committing the
// IndexedDB transaction. A value of one means that the result is ready.
function byteProgress(total: number, options: PackageTransferOptions) {
  let done = 0;
  return (bytes: number) => {
    done += bytes;
    options.onProgress?.(Math.min(0.98, (0.98 * done) / Math.max(1, total)));
    options.signal?.throwIfAborted();
  };
}
export const MAX_PACKAGE_BYTES = 2 * 1024 ** 3;
const MANIFEST = 'manifest.json',
  DOCUMENT = 'project.json',
  LIMIT_ENTRIES = 130,
  VERSION = 1;
const encoder = new TextEncoder(),
  decoder = new TextDecoder('utf-8', { fatal: true });
interface Entry {
  name: string;
  data: Blob;
  crc: number;
}
interface Directory {
  name: string;
  offset: number;
  size: number;
  crc: number;
}
const sig = (ok: unknown, message = 'Invalid project package.') => {
  if (!ok) throw Error(message);
};
const audioPath = (id: string) => 'audio/' + id + '.wav';
// Copy only the bounded project document. Audio members are scanned in place.
async function scanMember(
  data: Blob,
  signal: AbortSignal | undefined,
  progress: (count: number) => void,
  copy?: Uint8Array,
) {
  const hash = new Sha256();
  let crc = -1;
  for (let p = 0; p < data.size; p += 1024 * 1024) {
    signal?.throwIfAborted();
    const block = new Uint8Array(
      await data.slice(p, p + 1024 * 1024).arrayBuffer(),
    );
    signal?.throwIfAborted();
    hash.update(block);
    crc = crcUpdate(crc, block);
    copy?.set(block, p);
    progress(block.length);
  }
  return { digest: hash.finish(), crc: (crc ^ -1) >>> 0 };
}
const metaEntry = (name: string, data: string): Entry => {
  const bytes = encoder.encode(data);
  return { name, data: new Blob([bytes]), crc: crc32(bytes) };
};

/** Stored ZIP members keep WAV containers seekable. The Blob constructor
 * combines file-backed slices without making a contiguous multi-GB buffer. */
function buildZip(entries: Entry[]) {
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
  sig(
    pos + dirSize + 22 <= MAX_PACKAGE_BYTES,
    'The portable project exceeds 2 GiB.',
  );
  const end = new Uint8Array(22),
    v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, entries.length, true);
  v.setUint16(10, entries.length, true);
  v.setUint32(12, dirSize, true);
  v.setUint32(16, pos, true);
  return new Blob([...body, ...directory, end], { type: 'application/zip' });
}
async function readZip(file: Blob, signal?: AbortSignal) {
  signal?.throwIfAborted();
  sig(
    file.size >= 22 && file.size <= MAX_PACKAGE_BYTES,
    'Choose a portable project package up to 2 GiB.',
  );
  // Locate the real end-of-central-directory even if a ZIP-aware tool added a comment.
  const tailStart = Math.max(0, file.size - 65557),
    tail = new DataView(await file.slice(tailStart).arrayBuffer());
  let e = tail.byteLength - 22;
  for (; e >= 0; e--) {
    if (
      tail.getUint32(e, true) === 0x06054b50 &&
      e + 22 + tail.getUint16(e + 20, true) === tail.byteLength
    )
      break;
  }
  sig(e >= 0, 'No ZIP directory found.');
  const count = tail.getUint16(e + 10, true),
    dirSize = tail.getUint32(e + 12, true),
    dirStart = tail.getUint32(e + 16, true);
  sig(
    tail.getUint32(e + 4, true) === 0 &&
      tail.getUint16(e + 8, true) === count &&
      count >= 2 &&
      count <= LIMIT_ENTRIES &&
      dirSize <= 131072 &&
      dirStart + dirSize === tailStart + e,
    'Invalid ZIP directory.',
  );
  const bytes = new Uint8Array(
      await file.slice(dirStart, dirStart + dirSize).arrayBuffer(),
    ),
    v = new DataView(bytes.buffer);
  const central: Directory[] = [],
    names = new Set<string>();
  let p = 0;
  for (let i = 0; i < count; i++) {
    sig(p + 46 <= bytes.length && v.getUint32(p, true) === 0x02014b50);
    const compressed = v.getUint32(p + 20, true),
      size = v.getUint32(p + 24, true),
      n = v.getUint16(p + 28, true),
      extra = v.getUint16(p + 30, true),
      comment = v.getUint16(p + 32, true);
    sig(
      v.getUint16(p + 10, true) === 0 &&
        compressed === size &&
        (v.getUint16(p + 8, true) & ~0x800) === 0,
      'Choose the original CHROMAFORGE package with stored ZIP members.',
    );
    sig(
      v.getUint16(p + 34, true) === 0 &&
        n > 0 &&
        n < 128 &&
        p + 46 + n + extra + comment <= bytes.length,
    );
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + n));
    sig(
      !names.has(name) &&
        (name === MANIFEST ||
          name === DOCUMENT ||
          /^audio\/[0-9a-f]{64}\.wav$/.test(name)),
      'Unexpected or duplicate project package member.',
    );
    names.add(name);
    central.push({
      name,
      offset: v.getUint32(p + 42, true),
      size,
      crc: v.getUint32(p + 16, true),
    });
    p += 46 + n + extra + comment;
  }
  sig(
    p === dirSize && names.has(MANIFEST) && names.has(DOCUMENT),
    'Incomplete package directory.',
  );
  central.sort((a, b) => a.offset - b.offset);
  let end = 0;
  const entries = new Map<string, Entry>();
  for (const c of central) {
    signal?.throwIfAborted();
    sig(
      c.offset === end && c.offset + 30 <= dirStart,
      'Overlapping or hidden ZIP members.',
    );
    const h = new DataView(
      await file.slice(c.offset, c.offset + 30).arrayBuffer(),
    );
    sig(
      h.getUint32(0, true) === 0x04034b50 &&
        (h.getUint16(6, true) & ~0x800) === 0 &&
        !h.getUint16(8, true) &&
        h.getUint32(14, true) === c.crc &&
        h.getUint32(18, true) === c.size &&
        h.getUint32(22, true) === c.size,
    );
    const n = h.getUint16(26, true),
      extra = h.getUint16(28, true);
    sig(n === c.name.length);
    const start = c.offset + 30 + n + extra;
    end = start + c.size;
    sig(end <= dirStart);
    sig(
      decoder.decode(
        await file.slice(c.offset + 30, c.offset + 30 + n).arrayBuffer(),
      ) === c.name,
    );
    entries.set(c.name, {
      name: c.name,
      crc: c.crc,
      data: file.slice(start, end),
    });
  }
  sig(end === dirStart);
  return entries;
}
export async function exportProjectPackage(
  project: Project,
  options: PackageTransferOptions = {},
): Promise<Blob> {
  options.signal?.throwIfAborted();
  options.onProgress?.(0);
  options.signal?.throwIfAborted();
  const document = new Blob([exportProject(project)]);
  const progress = byteProgress(
    document.size + project.timeline.assets.reduce((n, a) => n + a.bytes, 0),
    options,
  );
  const docSum = await scanMember(document, options.signal, progress);
  const files: Entry[] = [];
  for (const asset of project.timeline.assets) {
    options.signal?.throwIfAborted();
    const local = await storedAudio(asset.id);
    sig(
      sameAudio(local.ref, asset),
      'Cannot export mismatched audio for ' + asset.name + '.',
    );
    // Verify the backup against the immutable content ID before offering it
    // for download, including when a local blob has the right size but bad data.
    const sum = await scanMember(local.blob, options.signal, progress);
    sig(
      sum.digest === asset.id,
      'The local audio for ' +
        asset.name +
        ' is damaged. Restore it from a project package.',
    );
    files.push({ name: audioPath(asset.id), crc: sum.crc, data: local.blob });
  }
  const manifest = {
    format: 'chromaforge.package',
    version: VERSION,
    projectSha256: docSum.digest,
    audio: project.timeline.assets.map((a) => a.id),
  };
  options.signal?.throwIfAborted();
  const result = buildZip([
    metaEntry(MANIFEST, JSON.stringify(manifest)),
    { name: DOCUMENT, data: document, crc: docSum.crc },
    ...files,
  ]);
  options.onProgress?.(1);
  return result;
}
async function small(entry: Entry, max: number) {
  sig(
    entry.data.size > 0 && entry.data.size <= max,
    'Oversized project metadata.',
  );
  const bytes = new Uint8Array(await entry.data.arrayBuffer());
  sig(crc32(bytes) === entry.crc, 'Damaged project metadata checksum.');
  return bytes;
}
export async function importProjectPackage(
  file: Blob,
  options: PackageTransferOptions = {},
): Promise<Project> {
  options.signal?.throwIfAborted();
  options.onProgress?.(0);
  options.signal?.throwIfAborted();
  const entries = await readZip(file, options.signal),
    m = JSON.parse(decoder.decode(await small(entries.get(MANIFEST)!, 32768)));
  sig(
    m?.format === 'chromaforge.package' &&
      m.version === VERSION &&
      Array.isArray(m.audio) &&
      m.audio.length <= 128,
    'Unsupported portable project manifest.',
  );
  const docEntry = entries.get(DOCUMENT)!;
  sig(
    docEntry.data.size > 0 && docEntry.data.size <= MAX_PROJECT_BYTES,
    'Oversized project metadata.',
  );
  const progress = byteProgress(
    [...entries.values()].reduce(
      (n, e) => n + (e.name === MANIFEST ? 0 : e.data.size),
      0,
    ),
    options,
  );
  const doc = new Uint8Array(docEntry.data.size);
  const docSum = await scanMember(docEntry.data, options.signal, progress, doc);
  sig(
    docSum.crc === docEntry.crc && docSum.digest === m.projectSha256,
    'Project document integrity check failed.',
  );
  const project = parseProject(decoder.decode(doc)),
    refs = project.timeline.assets;
  sig(
    entries.size === refs.length + 2 &&
      JSON.stringify(refs.map((a) => a.id)) === JSON.stringify(m.audio),
    'The audio manifest disagrees with the project.',
  );
  options.signal?.throwIfAborted();
  const prepared: PreparedAudio[] = [];
  for (const ref of refs) {
    const entry = entries.get(audioPath(ref.id));
    sig(
      entry && entry.data.size === ref.bytes,
      'Missing or incomplete audio for ' + ref.name + '.',
    );
    const item = await inspectTimelineAudio(entry!.data, ref.name, {
      signal: options.signal,
      onBytesRead: progress,
    });
    sig(
      item.crc === entry!.crc && sameAudio(item.ref, ref),
      'Audio integrity check failed for ' + ref.name + '.',
    );
    prepared.push(item);
  }
  // Validate every track and checksum before staging any mutation. A quota
  // failure or conflicting immutable ID aborts the whole import transaction.
  options.signal?.throwIfAborted();
  await persistAudioBatch(prepared, true, options.signal);
  options.onProgress?.(1);
  return project;
}
