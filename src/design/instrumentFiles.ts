import {
  needsExtendedSampler,
  usesStereoSampler,
  parseUserInstrument,
  type UserInstrument,
  type UserSample,
  type UserZone,
} from '../model/userInstrument';

const format = 'chromaforge.sample-instrument';
const maximumFileBytes = 8 * 1024 * 1024;
export function instrumentFile(instrument: UserInstrument) {
  const bank = parseUserInstrument(instrument);
  return new Blob(
    [JSON.stringify({ format, version: usesStereoSampler(bank) ? 3 : needsExtendedSampler(bank) ? 2 : 1, instrument: bank })],
    { type: 'application/json' },
  );
}
export async function readInstrumentFile(file: Blob) {
  if (file.size > maximumFileBytes) throw Error('Choose an instrument file of 8 MiB or less.');
  let value;
  try {
    value = JSON.parse(await file.text());
  } catch {
    throw Error('This file does not contain readable instrument JSON.');
  }
  if (!value || value.format !== format || (value.version !== 1 && value.version !== 2 && value.version !== 3)) {
    throw Error('Choose a supported CHROMAFORGE sample instrument file.');
  }
  return parseUserInstrument(value.instrument);
}

export const kilnBellsUrl = (import.meta.env?.BASE_URL ?? './') + 'instruments/kiln-bells.chromainstrument.json';
export async function loadKilnBells(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(20000);
  const response = await fetch(kilnBellsUrl, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw Error('Could not open the Kiln Bells recordings. Try again.');
  return readInstrumentFile(await response.blob());
}

export function zoneFromFilename(sample: UserSample): UserZone {
  const stem = sample.name.replace(/\.[^.]+$/, '');
  const note = /(?:^|[^a-z\d])([A-G])([#♯b♭]?)(-1|[0-9])(?=$|[^a-z\d])/i.exec(stem);
  const chromatic: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const pitch = note
    ? 12 * (Number(note[3]) + 1) +
      chromatic[note[1].toUpperCase()] +
      (/[#♯]/.test(note[2]) ? 1 : /[b♭]/.test(note[2]) ? -1 : 0)
    : 60;
  const velocity = /(?:^|[^a-z\d])(?:v|vel)(\d{1,3})-(\d{1,3})(?=$|[^a-z\d])/i.exec(stem);
  const lo = Number(velocity?.[1]),
    hi = Number(velocity?.[2]);
  const haveVelocity = lo >= 1 && hi <= 127 && lo <= hi;
  return {
    root: pitch >= 0 && pitch <= 127 ? pitch : 60,
    lowKey: 0,
    highKey: 127,
    lowVelocity: haveVelocity ? lo : 1,
    highVelocity: haveVelocity ? hi : 127,
    sampleIds: [sample.id],
  };
}

export function pruneRecordings(instrument: UserInstrument, zones: UserZone[]): UserInstrument {
  const used = new Set(zones.flatMap((zone) => zone.sampleIds));
  return {
    ...instrument,
    samples: instrument.samples.filter((sample) => used.has(sample.id)),
    zones,
  };
}
