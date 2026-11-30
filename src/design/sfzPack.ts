import { unzipSync } from 'fflate';
import { MAX_SAMPLE_WAV_FILE_BYTES } from '../model/userInstrument';
import { importSfz } from './sfz';

const maxPackBytes = 32 * 1024 * 1024;
const maxMapBytes = 512 * 1024;

export async function readSfzPack(blob: Blob) {
  if (blob.size < 22 || blob.size > maxPackBytes)
    throw Error('Choose a sample pack ZIP up to 32 MiB with one SFZ map and its WAV files.');

  const data = new Uint8Array(await blob.arrayBuffer());
  let entries = 0, expanded = 0;
  const paths = new Set<string>();
  const files = unzipSync(data, {
    filter({ name, size, originalSize, compression }) {
      if (++entries > 256) throw Error('A sample pack can contain up to 256 archive entries.');
      const path = name.replaceAll('\\', '/');
      if (path.split('/').includes('__MACOSX') || !/\.(sfz|wav)$/i.test(path)) return false;
      if (path.startsWith('/') || /[:\x00-\x1f]/.test(path) || path.split('/').includes('..'))
        throw Error('Recordings and maps must use relative paths within the sample pack.');
      const key = path.toLowerCase().split('/').filter((part) => part && part !== '.').join('/');
      if (paths.has(key)) throw Error('The sample pack has duplicate paths. Give each recording a unique path.');
      paths.add(key);
      if (compression !== 0 && compression !== 8)
        throw Error('Use a ZIP with stored or Deflate-compressed recordings.');
      if (!compression && size !== originalSize) throw Error('The sample pack ZIP is damaged.');
      expanded += originalSize;
      const fileLimit = /\.sfz$/i.test(path) ? maxMapBytes : MAX_SAMPLE_WAV_FILE_BYTES;
      if (originalSize > fileLimit || expanded > maxPackBytes)
        throw Error('The unpacked map or recordings exceed the sample pack size limits.');
      return true;
    },
  });
  const members = Object.entries(files).map(([path, bytes]) => ({
    path: path.replaceAll('\\', '/').split('/').filter((part) => part && part !== '.').join('/'),
    bytes,
  }));
  const maps = members.filter((entry) => /\.sfz$/i.test(entry.path));
  if (maps.length !== 1)
    throw Error('Choose a ZIP containing one SFZ map. For multiple maps, extract the ZIP and use SFZ instrument exchange.');
  const map = maps[0];
  const directory = map.path.slice(0, map.path.lastIndexOf('/') + 1);
  const recordings = members.filter((entry) => /\.wav$/i.test(entry.path) && entry.path.startsWith(directory));
  if (!recordings.length) throw Error('The SFZ map needs WAV files stored beside it or in its sample folders.');
  return importSfz(
    new File([map.bytes as Uint8Array<ArrayBuffer>], map.path.slice(directory.length)),
    recordings.map(({ path, bytes }) => Object.assign(
      new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }),
      { name: path.slice(path.lastIndexOf('/') + 1), webkitRelativePath: path.slice(directory.length) },
    )),
    { exactPaths: true },
  );
}
