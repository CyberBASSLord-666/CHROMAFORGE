import { storedZip, type StoredEntry } from '../audio/storedZip';
import {
  importUserSample,
  matchedUserZone,
  parseUserInstrument,
  samplePlaybackFrames,
  USER_LAYER_LIMIT,
  USER_INSTRUMENT_BYTES,
  userSampleBytes,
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
// Ordinary SFZ players ignore the optional layer comment on our <group> headers.
const origins = new WeakMap<Opcodes, { group: number; layer?: number }>();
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
  let number = 0, groupIndex = 0, layer: number | undefined;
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
          groupIndex++;
          layer = undefined;
          scope = global;
        } else if (current === 'group') {
          groupIndex++;
          const hint = /\/\/\s*CHROMAFORGE layer (\d+)\s*$/.exec(raw);
          layer = hint ? numeric(hint[1], 1, 1, USER_LAYER_LIMIT, 'layer') : undefined;
          group = {};
          scope = group;
        } else if (current === 'region') {
          if (regions.length >= USER_ZONE_LIMIT * USER_SAMPLE_LIMIT)
            throw Error('The SFZ has too many regions.');
          scope = { ...global, ...group };
          origins.set(scope, { group: groupIndex, layer });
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
    region.sample = (prefix ? prefix + '/' : '') + safePath(region.sample);
    return region;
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
function zoneFor(op: Opcodes, sample: UserSample): UserZone {
  const frames = sample.frames;
  const offset = numeric(op.offset, 0, 0, frames - 2, 'offset');
  const last = numeric(op.end, frames - 1, offset + 1, frames - 1, 'end');
  const loop = op.loop_mode === 'loop_sustain' || op.loop_mode === 'loop_continuous';
  if (op.loop_mode && !loop && op.loop_mode !== 'no_loop')
    throw Error('Unsupported SFZ loop_mode: ' + op.loop_mode + '.');
  if (!loop && (op.loop_start !== undefined || op.loop_end !== undefined))
    throw Error('Choose a loop_mode before setting SFZ loop bounds.');
  const loopStart = numeric(op.loop_start, offset, offset, last - 1, 'loop_start');
  const loopEnd = numeric(op.loop_end, last, loopStart + 1, last, 'loop_end');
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
    ...(loopStart === offset ? {} : { loopStart: loopStart / frames }),
    ...(loopEnd === last ? {} : { loopEnd: (loopEnd + 1) / frames }),
    ...(op.loop_mode === 'loop_continuous' ? { loopMode: 'continuous' as const } : {}),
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
type Step = { frames: number; positions: ReturnType<typeof samplePlaybackFrames> };
type Sequence = { zone: UserZone; group: number; steps: Step[] };

// Find shared normalized bounds that re-export to the original frame positions of
// every alternate, even when their WAVs have different lengths.
function sharedBounds(steps: Step[]) {
  const start = Math.max(...steps.map((s) => s.positions.start / s.frames));
  const end = Math.min(...steps.map((s) => (s.positions.end + 1) / s.frames));
  const loopStart = Math.max(...steps.map((s) => s.positions.loopStart / s.frames));
  const loopEnd = Math.min(...steps.map((s) => (s.positions.loopEnd + 1) / s.frames));
  const bounds = { start, end, loopStart, loopEnd };
  if (start >= end || loopStart >= loopEnd) return;
  for (const { frames, positions } of steps) {
    const got = samplePlaybackFrames(bounds, frames);
    if (got.start !== positions.start || got.end !== positions.end ||
        got.loopStart !== positions.loopStart || got.loopEnd !== positions.loopEnd) return;
  }
  return bounds;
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
  const zones: UserZone[] = [];
  const preferredLayers = new Map<UserZone, number>();
  const sequences = new Map<string, Sequence[]>();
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
      size += userSampleBytes(take);
      if (size > USER_INSTRUMENT_BYTES) throw Error('The SFZ recordings exceed 4 MiB of PCM across all channels.');
      decoded.set(file, take);
      embedded.set(file, await hasEmbeddedLoop(file));
    }
    if (
      embedded.get(file) &&
      (!op.loop_mode || (op.loop_mode !== 'no_loop' && (op.loop_start === undefined || op.loop_end === undefined)))
    )
      throw Error(
        'This SFZ uses a loop embedded in ' +
          file.name +
          '. Set explicit region and loop bounds or loop_mode=no_loop.',
      );
    const z = zoneFor(op, take);
    const length = numeric(op.seq_length, 1, 1, USER_SAMPLE_LIMIT, 'seq_length');
    const position = numeric(op.seq_position, 1, 1, length, 'seq_position');
    const origin = origins.get(op)!;
    if (length === 1) {
      zones.push(z);
      if (origin.layer) preferredLayers.set(z, origin.layer);
    } else {
      const key = [z.root, z.lowKey, z.highKey, z.lowVelocity, z.highVelocity, length,
        z.loop ?? false, z.loopMode ?? '', z.gainDb, origin.layer ?? 0].join('/');
      const candidates = sequences.get(key) ?? [];
      const step = { frames: take.frames, positions: samplePlaybackFrames(z, take.frames) };
      // SFZ permits two distinct alternation groups over the same notes. A matching group
      // header disambiguates interleaved sequences; flat maps pair equal positions in order.
      const open = candidates.filter((candidate) => !candidate.zone.sampleIds[position - 1]);
      open.sort((a, b) => Number(b.group === origin.group) - Number(a.group === origin.group));
      let joined = false;
      for (const sequence of open) {
        const steps = [...sequence.steps, step];
        const bounds = sharedBounds(steps);
        if (!bounds) continue;
        sequence.zone.start = bounds.start;
        sequence.zone.end = bounds.end;
        if (z.loop) {
          sequence.zone.loopStart = bounds.loopStart;
          sequence.zone.loopEnd = bounds.loopEnd;
        }
        sequence.zone.sampleIds[position - 1] = take.id;
        sequence.steps.push(step);
        joined = true;
        break;
      }
      if (!joined) {
        z.sampleIds = Array<string>(length).fill('');
        z.sampleIds[position - 1] = take.id;
        candidates.push({ zone: z, group: origin.group, steps: [step] });
        sequences.set(key, candidates);
        zones.push(z);
        if (origin.layer) preferredLayers.set(z, origin.layer);
      }
    }
    if (zones.length > USER_ZONE_LIMIT) throw Error('An SFZ instrument can use up to 64 zones.');
  }
  if (zones.some((z) => z.sampleIds.includes('')))
    throw Error('The SFZ round-robin sequence is missing a position.');
  assignLayers(zones, preferredLayers);
  return parseUserInstrument({
    name: map.name.replace(/\.sfz$/i, '').slice(0, 96) || 'Imported SFZ',
    samples: [...decoded.values()],
    zones,
  });
}

function overlaps(a: UserZone, b: UserZone) {
  return a.lowKey <= b.highKey && b.lowKey <= a.highKey &&
    a.lowVelocity <= b.highVelocity && b.lowVelocity <= a.highVelocity;
}

function assignLayers(zones: UserZone[], preferred: Map<UserZone, number>) {
  const lanes: UserZone[][] = Array.from({ length: USER_LAYER_LIMIT }, () => []);
  // Preserve our own layer numbers and the file order of straightforward third-party maps.
  const ordered = [...zones].sort((a, b) => Number(preferred.has(b)) - Number(preferred.has(a)));
  for (const zone of ordered) {
    const available = (lane: UserZone[]) => lane.every((other) => !overlaps(other, zone));
    let lane = (preferred.get(zone) ?? 1) - 1;
    if (!available(lanes[lane])) lane = lanes.findIndex(available);
    if (lane < 0) {
      // File order can need nine greedy lanes for a map that actually fits eight. Find a
      // compatible assignment before rejecting it. Bound the work for untrusted input.
      const coloring = fitOverlappingRegions(zones);
      zones.forEach((z, i) => { z.layer = coloring[i]; });
      return;
    }
    zone.layer = lane + 1;
    lanes[lane].push(zone);
  }
}

function fitOverlappingRegions(zones: UserZone[]): number[] {
  const neighbors = zones.map((zone, i) =>
    zones.flatMap((other, j) => i !== j && overlaps(zone, other) ? [j] : []));
  const colors = zones.map(() => 0);
  let remainingSearch = 4096;

  // Prefer the most constrained unassigned region. Trying only one unused color skips
  // equivalent assignments (e.g. permuting all eight labels for nine overlapping zones).
  function fit(assigned: number, used: number): boolean {
    if (assigned === zones.length) return true;
    if (--remainingSearch < 0)
      throw Error('The SFZ overlap pattern is too complex to map automatically. Split it into smaller instruments.');
    let choice = -1;
    let blocked = new Set<number>();
    for (let i = 0; i < zones.length; i++) {
      if (colors[i]) continue;
      const unavailable = new Set(neighbors[i].map((j) => colors[j]).filter(Boolean));
      if (unavailable.size === USER_LAYER_LIMIT) return false;
      if (choice < 0 || unavailable.size > blocked.size ||
          (unavailable.size === blocked.size && neighbors[i].length > neighbors[choice].length)) {
        choice = i;
        blocked = unavailable;
      }
    }
    for (let layer = 1; layer <= Math.min(used + 1, USER_LAYER_LIMIT); layer++) {
      if (blocked.has(layer)) continue;
      colors[choice] = layer;
      if (fit(assigned + 1, Math.max(used, layer))) return true;
    }
    colors[choice] = 0;
    return false;
  }

  if (!fit(0, 0)) throw Error('This SFZ mapping exceeds the eight available simultaneous sample layers.');
  return colors;
}

interface Part { zone: UserZone; lowKey: number; highKey: number; lovel: number; hivel: number }

// Resolve nearest-root overlaps within each layer. Independent layers remain concurrent SFZ regions.
function layerRanges(zones: UserZone[], parts: Part[]) {
  const edges = [
    ...new Set([1, 128, ...zones.flatMap((z) => [z.lowVelocity, z.highVelocity + 1])]),
  ].sort((a, b) => a - b);
  const bank = { zones };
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
}
function ranges(bank: UserInstrument) {
  const parts: Part[] = [];
  const layers = [...new Set(bank.zones.map((z) => z.layer ?? 1))].sort((a, b) => a - b);
  for (const layer of layers) {
    layerRanges(bank.zones.filter((z) => (z.layer ?? 1) === layer), parts);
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
    v = new DataView(out.buffer), channels = sample.channels ?? 1;
  const label = (at: number, s: string) => {
    for (let n = 0; n < s.length; ++n) out[at + n] = s.charCodeAt(n);
  };
  label(0, 'RIFF');
  v.setUint32(4, out.length - 8, true);
  label(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, sample.rate, true);
  v.setUint32(28, sample.rate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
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
  let previousLayer = 0;
  for (const part of ranges(bank)) {
    const { zone, lowKey, highKey, lovel, hivel } = part;
    const layer = zone.layer ?? 1;
    if (layer !== previousLayer) {
      lines.push('<group> // CHROMAFORGE layer ' + layer);
      previousLayer = layer;
    }
    for (const [i, id] of zone.sampleIds.entries()) {
      const frames = takes.get(id)!.frames;
      const { start: offset, end, loopStart, loopEnd } = samplePlaybackFrames(zone, frames);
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
        'loop_mode=' + (zone.loopMode === 'continuous' ? 'loop_continuous' : zone.loop ? 'loop_sustain' : 'no_loop'),
      ];
      if (zone.loop) options.push('loop_start=' + loopStart, 'loop_end=' + loopEnd);
      if (zone.sampleIds.length > 1)
        options.push('seq_length=' + zone.sampleIds.length, 'seq_position=' + (i + 1));
      lines.push([...options, 'sample=' + paths.get(id)!].join(' '));
    }
  }
  entry(fileStem(bank.name) + '.sfz', new TextEncoder().encode(lines.join('\n') + '\n'));
  for (const sample of bank.samples) entry(paths.get(sample.id)!, wavBytes(sample));
  return storedZip(entries, 8 * 1024 * 1024, 'SFZ package exceeds 8 MiB.');
}
