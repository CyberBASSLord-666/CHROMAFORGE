import { storedZip, type StoredEntry } from '../audio/storedZip';
import {
  importUserSample,
  matchedUserZone,
  parseUserInstrument,
  USER_INSTRUMENT_BYTES,
  USER_SAMPLE_LIMIT,
  USER_ZONE_LIMIT,
  type UserInstrument,
  type UserSample,
  type UserZone,
} from '../model/userInstrument';
import { crc32 } from '../timeline/digest';
import { fileStem } from '../ui/Sessions';

const supported = new Set(
  'sample key lokey hikey pitch_keycenter lovel hivel volume offset end loop_mode loop_start loop_end seq_length seq_position'.split(
    ' ',
  ),
);
type Opcodes = Record<string, string>;
type LocalFile = Blob & { name: string; webkitRelativePath?: string };
const maxMapBytes = 512 * 1024;
function safePath(path: string) {
  const relative = path.trim().replaceAll('\\', '/');
  if (
    !relative ||
    relative.startsWith('/') ||
    /[:$*\x00-\x1f]/.test(relative) ||
    relative.split('/').includes('..')
  )
    throw Error('Use a local relative SFZ sample path inside the selected files: ' + path);
  return relative
    .split('/')
    .filter((v) => v && v !== '.')
    .join('/');
}

export function parseSfzMap(source: string): Opcodes[] {
  if (source.length > maxMapBytes) throw Error('SFZ maps must fit within 512 KiB.');
  const regions: Opcodes[] = [];
  let global: Opcodes = {},
    group: Opcodes = {},
    scope: Opcodes = {},
    current = '',
    prefix = '';
  let number = 0;
  for (const raw of source
    .replace(/^\uFEFF/, '')
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
    .split(/\r?\n/)) {
    number++;
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    if (line.startsWith('#'))
      throw Error('Unsupported SFZ directive at line ' + number + ': ' + line.split(/\s/)[0]);
    const tokens = [
      ...line.matchAll(
        /<([a-zA-Z_][\w]*)>|(?:^|\s)([A-Za-z_][\w]*)\s*=|(?<=>)([A-Za-z_][\w]*)\s*=/g,
      ),
    ];
    if (!tokens.length || line.slice(0, tokens[0].index).trim())
      throw Error('Unreadable SFZ syntax at line ' + number + '.');
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i],
        value = line.slice(token.index! + token[0].length, tokens[i + 1]?.index).trim();
      if (token[1]) {
        current = token[1].toLowerCase();
        if (value) throw Error('Unexpected text after <' + current + '> at line ' + number + '.');
        if (current === 'control') {
          scope = {};
        } else if (current === 'global') {
          global = {};
          group = {};
          scope = global;
        } else if (current === 'group') {
          group = {};
          scope = group;
        } else if (current === 'region') {
          if (regions.length >= USER_ZONE_LIMIT * USER_SAMPLE_LIMIT)
            throw Error('The SFZ has too many regions.');
          scope = { ...global, ...group };
          regions.push(scope);
        } else throw Error('Unsupported SFZ header <' + current + '> at line ' + number + '.');
        continue;
      }
      const op = (token[2] ?? token[3]).toLowerCase();
      if (current === 'control' && op === 'default_path') {
        if (regions.length) throw Error('Set default_path before the first SFZ region.');
        prefix = safePath(value.replace(/^"(.*)"$/, '$1'));
        continue;
      }
      if (!current || current === 'control' || !supported.has(op))
        throw Error('Unsupported SFZ opcode ' + op + ' at line ' + number + '.');
      if (!value) throw Error('Missing value for SFZ ' + op + ' at line ' + number + '.');
      if (op === 'key') scope.lokey = scope.hikey = scope.pitch_keycenter = value;
      else scope[op] = value.replace(/^"(.*)"$/, '$1');
    }
  }
  if (!regions.length) throw Error('The SFZ map needs at least one <region>.');
  return regions.map((region, index) => {
    if (!region.sample) throw Error('SFZ region ' + (index + 1) + ' has no sample.');
    return { ...region, sample: (prefix ? prefix + '/' : '') + safePath(region.sample) };
  });
}
function numeric(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
  name: string,
  whole = true,
) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) ||
    !Number.isFinite(n) ||
    (whole && !Number.isInteger(n)) ||
    n < min ||
    n > max
  )
    throw Error('Unsupported SFZ ' + name + ' value: ' + value);
  return n;
}
function pitch(value: string | undefined, fallback: number) {
  const m = value && /^([a-g])([#b]?)(-1|\d)$/i.exec(value);
  if (m) {
    const base: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
    value = String(
      (Number(m[3]) + 1) * 12 +
        base[m[1].toLowerCase()] +
        (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0),
    );
  }
  return numeric(value, fallback, 0, 127, 'MIDI key');
}
function resolveFile(path: string, selected: LocalFile[], exactPaths: boolean) {
  const relative = path.toLowerCase();
  const match = selected.filter((f) => {
    const candidate = (f.webkitRelativePath || f.name).replaceAll('\\', '/').toLowerCase();
    return candidate === relative || (!exactPaths && candidate.endsWith('/' + relative));
  });
  // A multi-file picker exposes only basenames. A directory picker preserves the tree.
  const eligible = match.length || exactPaths
    ? match
    : selected.filter(
        (f) => !f.webkitRelativePath && f.name.toLowerCase() === relative.split('/').at(-1),
      );
  if (eligible.length !== 1)
    throw Error(
      (eligible.length ? 'Ambiguous' : 'Missing') +
        ' SFZ recording: ' +
        path +
        '. Select its WAV or the folder containing the instrument.',
    );
  return eligible[0];
}
function zoneFor(op: Opcodes, sample: UserSample) {
  const frames = sample.frames;
  const offset = numeric(op.offset, 0, 0, frames - 2, 'offset');
  const last = numeric(op.end, frames - 1, offset + 1, frames - 1, 'end');
  const loop = op.loop_mode === 'loop_sustain';
  if (op.loop_mode && !['loop_sustain', 'no_loop'].includes(op.loop_mode))
    throw Error('Unsupported SFZ loop_mode: ' + op.loop_mode + '. Use no_loop or loop_sustain.');
  if (op.loop_start !== undefined || op.loop_end !== undefined) {
    if (
      !loop ||
      numeric(op.loop_start, 0, 0, frames - 1, 'loop_start') !== offset ||
      numeric(op.loop_end, frames - 1, 0, frames - 1, 'loop_end') !== last
    )
      throw Error('SFZ sustain-loop bounds must match the region trim.');
  } else if (loop && (offset !== 0 || last !== frames - 1)) {
    throw Error('Specify loop_start and loop_end for a trimmed SFZ sustain loop.');
  }
  const lowKey = pitch(op.lokey, 0),
    highKey = pitch(op.hikey, 127);
  const lowVelocity = Math.max(1, numeric(op.lovel, 1, 0, 127, 'lovel'));
  const highVelocity = numeric(op.hivel, 127, lowVelocity, 127, 'hivel');
  return {
    root: pitch(op.pitch_keycenter, 60),
    lowKey,
    highKey,
    lowVelocity,
    highVelocity,
    ...(offset ? { start: offset / frames } : {}),
    ...(last < frames - 1 ? { end: (last + 1) / frames } : {}),
    ...(loop ? { loop: true } : {}),
    gainDb: numeric(op.volume, 0, -48, 12, 'volume', false),
    sampleIds: [sample.id],
  };
}
async function hasEmbeddedLoop(file: LocalFile) {
  const data = new DataView(await file.arrayBuffer());
  for (let pos = 12; pos + 8 <= data.byteLength; ) {
    const length = data.getUint32(pos + 4, true);
    if (pos + 8 + length > data.byteLength) break;
    if (
      data.getUint32(pos) === 0x736d706c &&
      length >= 36 &&
      data.getUint32(pos + 8 + 28, true) > 0
    )
      return true;
    pos += 8 + length + (length & 1);
  }
  return false;
}
export async function importSfz(
  map: LocalFile,
  recordings: LocalFile[],
  options: { exactPaths?: boolean } = {},
): Promise<UserInstrument> {
  if (map.size > maxMapBytes) throw Error('SFZ maps must fit within 512 KiB.');
  if (recordings.length > 1024) throw Error('Select a folder with at most 1,024 WAV files.');
  const regions = parseSfzMap(await map.text());
  const decoded = new Map<LocalFile, UserSample>();
  const resolved = new Map<LocalFile, string>();
  const embedded = new Map<LocalFile, boolean>();
  const zones: UserZone[] = [],
    sequences = new Map<string, { zone: UserZone; length: number }>();
  let size = 0;
  for (const op of regions) {
    const file = resolveFile(op.sample, recordings, options.exactPaths === true);
    if (resolved.has(file) && resolved.get(file) !== op.sample.toLowerCase())
      throw Error(
        'Several SFZ paths resolve to ' +
          file.name +
          '. Select the recordings folder to disambiguate them.',
      );
    resolved.set(file, op.sample.toLowerCase());
    let take = decoded.get(file);
    if (!take) {
      if (decoded.size >= USER_SAMPLE_LIMIT)
        throw Error('An SFZ instrument can use up to 32 distinct WAVs.');
      take = await importUserSample(file);
      size += take.frames * 2;
      if (size > USER_INSTRUMENT_BYTES) throw Error('The SFZ recordings exceed 4 MiB of mono PCM.');
      decoded.set(file, take);
      embedded.set(file, await hasEmbeddedLoop(file));
    }
    if (
      embedded.get(file) &&
      (!op.loop_mode || (op.loop_mode === 'loop_sustain' && (!op.loop_start || !op.loop_end)))
    )
      throw Error(
        'This SFZ uses a loop embedded in ' +
          file.name +
          '. Set explicit region and loop bounds or loop_mode=no_loop.',
      );
    const z = zoneFor(op, take);
    const length = numeric(op.seq_length, 1, 1, USER_SAMPLE_LIMIT, 'seq_length');
    const position = numeric(op.seq_position, 1, 1, length, 'seq_position');
    const key = [z.root, z.lowKey, z.highKey, z.lowVelocity, z.highVelocity].join('/');
    if (length === 1) {
      zones.push(z);
    } else {
      const sequence = sequences.get(key);
      if (sequence) {
        const base = sequence.zone;
        if (
          sequence.length !== length ||
          base.sampleIds[position - 1] ||
          base.loop !== z.loop ||
          base.gainDb !== z.gainDb ||
          Math.abs((base.start ?? 0) - (z.start ?? 0)) > 1 / take.frames ||
          Math.abs((base.end ?? 1) - (z.end ?? 1)) > 1 / take.frames
        )
          throw Error(
            'SFZ round-robin steps must have distinct positions and matching playback settings.',
          );
        base.sampleIds[position - 1] = take.id;
      } else {
        z.sampleIds = Array<string>(length).fill('');
        z.sampleIds[position - 1] = take.id;
        sequences.set(key, { zone: z, length });
        zones.push(z);
      }
    }
    if (zones.length > USER_ZONE_LIMIT) throw Error('An SFZ instrument can use up to 64 zones.');
  }
  if (zones.some((z) => z.sampleIds.includes('')))
    throw Error('The SFZ round-robin sequence is missing a position.');
  if (
    zones.some((z, i) =>
      zones
        .slice(0, i)
        .some(
          (o) =>
            z.lowKey <= o.highKey &&
            z.highKey >= o.lowKey &&
            z.lowVelocity <= o.highVelocity &&
            z.highVelocity >= o.lowVelocity,
        ),
    )
  )
    throw Error(
      'This SFZ layers multiple simultaneous regions on the same key and velocity. Use non-overlapping zones or a round-robin sequence.',
    );
  return parseUserInstrument({
    name: map.name.replace(/\.sfz$/i, '').slice(0, 96) || 'Imported SFZ',
    samples: [...decoded.values()],
    zones,
  });
}

// Resolve nearest-root overlaps into mutually exclusive regions for SFZ players, which otherwise layer all matches.
function ranges(bank: UserInstrument) {
  const edges = [
    ...new Set([1, 128, ...bank.zones.flatMap((z) => [z.lowVelocity, z.highVelocity + 1])]),
  ].sort((a, b) => a - b);
  const parts: { zone: UserZone; lowKey: number; highKey: number; lovel: number; hivel: number }[] =
    [];
  for (let i = 0; i < edges.length - 1; ++i) {
    const lovel = edges[i],
      hivel = edges[i + 1] - 1;
    for (let key = 0; key < 128; ) {
      const lo = key,
        z = matchedUserZone(bank, key++, lovel);
      while (key < 128 && matchedUserZone(bank, key, lovel) === z) key++;
      if (!z) continue;
      const prev = parts.find(
        (p) => p.zone === z && p.lowKey === lo && p.highKey === key - 1 && p.hivel === lovel - 1,
      );
      if (prev) prev.hivel = hivel;
      else parts.push({ zone: z, lowKey: lo, highKey: key - 1, lovel, hivel });
    }
  }
  if (parts.length > USER_ZONE_LIMIT)
    throw Error(
      'The overlapping mapping expands to more than 64 SFZ zones. Narrow the ranges or download the native instrument file.',
    );
  return parts;
}

function wavBytes(sample: UserSample) {
  const raw = atob(sample.pcm),
    out = new Uint8Array(44 + raw.length),
    v = new DataView(out.buffer);
  const label = (at: number, s: string) => {
    for (let n = 0; n < s.length; ++n) out[at + n] = s.charCodeAt(n);
  };
  label(0, 'RIFF');
  v.setUint32(4, out.length - 8, true);
  label(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sample.rate, true);
  v.setUint32(28, sample.rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  label(36, 'data');
  v.setUint32(40, raw.length, true);
  for (let i = 0; i < raw.length; ++i) out[44 + i] = raw.charCodeAt(i);
  return out;
}
export function exportSfz(instrument: UserInstrument) {
  const bank = parseUserInstrument(instrument);
  const paths = new Map(
    bank.samples.map((s, i) => [
      s.id,
      'samples/' +
        String(i + 1).padStart(2, '0') +
        '-' +
        fileStem(s.name.replace(/\.wav$/i, '')) +
        '.wav',
    ]),
  );
  const takes = new Map(bank.samples.map((s) => [s.id, s]));
  const entries: StoredEntry[] = [],
    lines = ['// CHROMAFORGE sample instrument'];
  const entry = (name: string, bytes: Uint8Array<ArrayBuffer>) =>
    entries.push({ name, data: new Blob([bytes]), crc: crc32(bytes) });
  for (const part of ranges(bank)) {
    const { zone, lowKey, highKey, lovel, hivel } = part;
    for (const [i, id] of zone.sampleIds.entries()) {
      const frames = takes.get(id)!.frames;
      const offset = Math.min(frames - 2, Math.floor((zone.start ?? 0) * frames + 1e-9));
      const end = Math.max(
        offset + 1,
        Math.min(frames - 1, Math.ceil((zone.end ?? 1) * frames - 1e-9) - 1),
      );
      const options = [
        '<region>',
        'lokey=' + lowKey,
        'hikey=' + highKey,
        'pitch_keycenter=' + zone.root,
        'lovel=' + lovel,
        'hivel=' + hivel,
        'volume=' + (zone.gainDb ?? 0),
        'offset=' + offset,
        'end=' + end,
        'loop_mode=' + (zone.loop ? 'loop_sustain' : 'no_loop'),
      ];
      if (zone.loop) options.push('loop_start=' + offset, 'loop_end=' + end);
      if (zone.sampleIds.length > 1)
        options.push('seq_length=' + zone.sampleIds.length, 'seq_position=' + (i + 1));
      lines.push([...options, 'sample=' + paths.get(id)!].join(' '));
    }
  }
  entry(fileStem(bank.name) + '.sfz', new TextEncoder().encode(lines.join('\n') + '\n'));
  for (const sample of bank.samples) entry(paths.get(sample.id)!, wavBytes(sample));
  return storedZip(entries, 8 * 1024 * 1024, 'SFZ package exceeds 8 MiB.');
}
