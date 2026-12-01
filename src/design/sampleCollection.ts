import {
  USER_INSTRUMENT_BYTES,
  userSampleBytes,
  type UserInstrument,
  type UserSample,
} from '../model/userInstrument';

export const COLLECTION_FILE_LIMIT = 4096;
export interface SampleEntry {
  id: number;
  file: File;
  path: string;
  search: string;
}
const fold = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
/** Keep selected File handles and path metadata only. The browser owns the source bytes. */
export function sampleCollection(files: ArrayLike<File>): SampleEntry[] {
  if (files.length > COLLECTION_FILE_LIMIT)
    throw Error('Choose a smaller folder or at most 4,096 files.');
  const entries: SampleEntry[] = [];
  for (let id = 0; id < files.length; id++) {
    const file = files[id];
    if (
      !/\.wav$/i.test(file.name) &&
      !['audio/wav', 'audio/x-wav', 'audio/wave'].includes(file.type)
    )
      continue;
    const path = file.webkitRelativePath || file.name;
    entries.push({ id, file, path, search: fold(path) });
  }
  if (!entries.length)
    throw Error('No WAVs were selected. Choose a folder containing WAVs or use Choose WAV files.');
  return entries.sort((a, b) => a.search.localeCompare(b.search) || a.id - b.id);
}
export function searchSamples(entries: SampleEntry[], query: string) {
  const terms = fold(query).trim().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => terms.every((term) => entry.search.includes(term)));
}
export function replaceMappedSample(
  bank: UserInstrument,
  id: string,
  replacement: UserSample,
): UserInstrument {
  if (!bank.samples.some((s) => s.id === id))
    throw Error('The recording to replace is no longer mapped.');
  const bytes = bank.samples.reduce(
    (n, s) => n + userSampleBytes(s.id === id ? replacement : s),
    0,
  );
  if (bytes > USER_INSTRUMENT_BYTES)
    throw Error(
      'The replacement exceeds the instrument’s 4 MiB audio budget. Shorten the WAV or remove a zone.',
    );
  for (let i = 0; i < bank.zones.length; ++i) {
    const z = bank.zones[i];
    if (!z.sampleIds.includes(id)) continue;
    const first = Math.floor((z.start ?? 0) * replacement.frames + 1e-9);
    const end = Math.ceil((z.end ?? 1) * replacement.frames - 1e-9);
    if (end - first < 2)
      throw Error(
        'This recording is too short for the trim in zone ' +
          (i + 1) +
          '. Widen the trim or choose a longer WAV.',
      );
  }
  return { ...bank, samples: bank.samples.map((s) => (s.id === id ? { ...replacement, id } : s)) };
}
