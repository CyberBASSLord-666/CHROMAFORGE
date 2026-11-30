import { readWavMetadata } from '../audio/wavInfo';
import { collectionMember, mergeCollections, readCollections, updateCollections, type ContentCollection } from '../model/collections';
import { crc32, Sha256 } from '../timeline/digest';
import {
  listRecordings, loadRecording, recordingIdentity, saveRecordingBytes,
  validRecordingName, wavStorageError, type RecordingEntry, type RecordingSource,
} from './wavRecovery';

export const MAX_RECORDING_BACKUP_BYTES = 256 * 1024 ** 2;
const metadataLimit = 64 * 1024;
const magic = new TextEncoder().encode('CHRMTAKE');
const headerBytes = 16;
const sizeMessage = 'Recording backups support WAVs up to 256 MiB. Open the recording and choose Download WAV for a larger take.';
const invalid = 'Choose a complete CHROMAFORGE recording backup (.chromatake).';
const sources: RecordingSource[] = ['Live performance', 'Studio export', 'Timeline export', 'Recovered WAV'];

interface RecordingManifest {
  format: 'chromaforge.recording';
  version: 1;
  id: string;
  name: string;
  bytes: number;
  sha256: string;
  finishedAt: number;
  project: string;
  source: RecordingSource;
  collections: { id: string; name: string }[];
}

function memberships(manifest: RecordingManifest) {
  const member = collectionMember('recording', manifest.id);
  // Reuse all library name, ID, uniqueness and capacity checks. Only this take can be assigned.
  return mergeCollections([], manifest.collections.map(({ id, name }) => ({ id, name, members: [member] })));
}

function parseManifest(value: unknown, bytes: number): RecordingManifest {
  const m = value as Partial<RecordingManifest> | null;
  if (!m || m.format !== 'chromaforge.recording' || m.version !== 1) throw Error(invalid);
  if (
    typeof m.id !== 'string' || !/^[A-Za-z0-9_-]{1,90}$/.test(m.id) || m.id === 'legacy-latest' ||
    !validRecordingName(m.name) || m.bytes !== bytes || typeof m.sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(m.sha256) || typeof m.finishedAt !== 'number' || !Number.isFinite(m.finishedAt) ||
    m.finishedAt < 0 || m.finishedAt > 8.64e15 || typeof m.project !== 'string' || m.project.length > 512 ||
    !sources.includes(m.source as RecordingSource) || !Array.isArray(m.collections) || m.collections.length > 64 ||
    m.collections.some((row) => !row || typeof row !== 'object' || typeof row.id !== 'string' || typeof row.name !== 'string')
  ) throw Error('The recording backup contains invalid metadata.');
  const parsed = m as RecordingManifest;
  memberships(parsed);
  return parsed;
}

async function fingerprint(blob: Blob) {
  const hash = new Sha256();
  const chunk = 1024 * 1024;
  for (let offset = 0; offset < blob.size; offset += chunk)
    hash.update(new Uint8Array(await blob.slice(offset, offset + chunk).arrayBuffer()));
  return hash.finish();
}

export async function exportRecordingBackup(row: RecordingEntry) {
  if (row.size > MAX_RECORDING_BACKUP_BYTES) throw Error(sizeMessage);
  const id = recordingIdentity(row);
  if (!id) throw Error('Allow browser storage to assign this recovered recording a transfer ID.');
  const take = await loadRecording(row.id);
  if (!take) throw Error('The stored WAV is missing or unreadable.');
  const rows = await readCollections();
  const member = collectionMember('recording', id);
  const manifest: RecordingManifest = {
    format: 'chromaforge.recording', version: 1, id, name: take.name, bytes: take.blob.size,
    sha256: await fingerprint(take.blob), finishedAt: row.finishedAt, source: row.source, project: row.project,
    collections: rows.filter((item) => item.members.includes(member)).map(({ id, name }) => ({ id, name })),
  };
  parseManifest(manifest, take.blob.size);
  const metadata = new TextEncoder().encode(JSON.stringify(manifest));
  if (metadata.length > metadataLimit) throw Error('Recording metadata exceeds the backup size limit.');
  const header = new Uint8Array(headerBytes);
  header.set(magic);
  const view = new DataView(header.buffer);
  view.setUint32(8, metadata.length, true);
  view.setUint32(12, crc32(metadata), true);
  return { collectionCount: manifest.collections.length, name: take.name.replace(/\.wav$/i, '.chromatake'), blob: new Blob([header, metadata, take.blob], { type: 'application/octet-stream' }) };
}

async function unpack(file: Blob) {
  if (file.size > MAX_RECORDING_BACKUP_BYTES + metadataLimit + headerBytes) throw Error(sizeMessage);
  if (file.size < headerBytes + 44) throw Error(invalid);
  const header = new DataView(await file.slice(0, headerBytes).arrayBuffer());
  if (!magic.every((byte, i) => header.getUint8(i) === byte)) throw Error(invalid);
  const length = header.getUint32(8, true);
  const offset = headerBytes + length;
  if (!length || length > metadataLimit || offset + 44 > file.size) throw Error(invalid);
  if (file.size - offset > MAX_RECORDING_BACKUP_BYTES) throw Error(sizeMessage);
  const metadata = new Uint8Array(await file.slice(headerBytes, offset).arrayBuffer());
  if (crc32(metadata) !== header.getUint32(12, true)) throw Error('Damaged recording backup metadata.');
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(metadata)); }
  catch { throw Error('Unreadable recording backup metadata.'); }
  const blob = file.slice(offset, file.size, 'audio/wav');
  const manifest = parseManifest(value, blob.size);
  const audio = await readWavMetadata(blob);
  if (!audio) throw Error('The backup contains an unreadable WAV.');
  if (await fingerprint(blob) !== manifest.sha256) throw Error('The WAV checksum failed. Choose an intact backup.');
  return { blob, manifest, audio };
}

async function matchingRecording(manifest: RecordingManifest) {
  const row = (await listRecordings()).find((item) => recordingIdentity(item) === manifest.id);
  if (!row) return null;
  if (row.size === manifest.bytes) {
    const local = await loadRecording(row.id);
    if (local && await fingerprint(local.blob) === manifest.sha256) return row;
  }
  throw Error('A different WAV already uses this recording ID. Your local audio and collections were preserved.');
}

export async function importRecordingBackup(file: Blob) {
  const { manifest, blob, audio } = await unpack(file);
  const incoming = memberships(manifest);
  // Validate available collection capacity before writing the audio. Other tabs can still
  // change it between the two independent IndexedDB commits.
  if (incoming.length) mergeCollections(await readCollections(), incoming);
  let entry = await matchingRecording(manifest);
  let added = false;
  if (!entry) {
    try {
      entry = await saveRecordingBytes({
        id: manifest.id, name: manifest.name, finishedAt: manifest.finishedAt,
        project: manifest.project, source: manifest.source, size: blob.size, audio,
      }, blob);
      added = true;
    } catch (error) {
      // A concurrent import may have completed after our catalog read. Never overwrite it.
      entry = await matchingRecording(manifest);
      if (!entry) throw Error(wavStorageError(error));
    }
  }
  if (incoming.length) {
    try { await updateCollections((current) => mergeCollections(current, incoming)); }
    catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw Error('Your WAV is on the shelf. Reimport this backup to finish restoring its collections. ' + reason);
    }
  }
  return { entry, added, collectionCount: incoming.length };
}

export function removeRecordingMemberships(rows: ContentCollection[], id: string) {
  const key = collectionMember('recording', id);
  return rows.map((row) => ({ ...row, members: row.members.filter((member) => member !== key) }));
}
