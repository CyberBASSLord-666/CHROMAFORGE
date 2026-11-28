import { collectProjectAudio } from '../studio/freeze';
import {
  exportProject,
  parseProject,
  MAX_PROJECT_BYTES,
  MAX_SAMPLED_PROJECT_BYTES,
  type Project,
} from '../model/project';

const JSON_TRANSFER = 'chromaforge.portable-json';
function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(Error('Could not encode portable audio.'));
    reader.readAsDataURL(blob);
  });
}

export async function projectJSONFile(project: Project): Promise<Blob> {
  const assets = collectProjectAudio(project);
  if (!assets.length) {
    return new Blob([exportProject(project)], { type: 'application/json' });
  }
  const bytes = assets.reduce((total, file) => total + file.bytes, 0);
  if ((bytes * 4) / 3 >= MAX_PROJECT_BYTES) {
    throw Error(
      'This audio exceeds the 16 MiB JSON limit. Choose Export project bundle to include every take.',
    );
  }
  const { exportProjectPackage } = await import('../timeline/package');
  const archive = await exportProjectPackage(project);
  if ((archive.size * 4) / 3 + 128 > MAX_PROJECT_BYTES)
    throw Error('Choose Export project bundle for a project of this size.');
  return new Blob(
    [JSON.stringify({ format: JSON_TRANSFER, version: 1, archive: await base64(archive) })],
    { type: 'application/json' },
  );
}

export async function readProjectJSON(file: File): Promise<Project> {
  if (file.size > MAX_SAMPLED_PROJECT_BYTES)
    throw Error('This JSON exceeds the 64 MiB sampled project limit.');
  const value: unknown = JSON.parse(await file.text());
  if (value && typeof value === 'object' && 'format' in value && value.format === JSON_TRANSFER) {
    if (file.size > MAX_PROJECT_BYTES)
      throw Error('Choose a project bundle for timeline audio over the 16 MiB JSON limit.');
    if (
      !('version' in value) ||
      value.version !== 1 ||
      !('archive' in value) ||
      typeof value.archive !== 'string'
    )
      throw Error('Invalid portable project JSON.');
    const data = Uint8Array.from(atob(value.archive), (ch) => ch.charCodeAt(0));
    const { importProjectPackage } = await import('../timeline/package');
    return importProjectPackage(new Blob([data]));
  }
  const project = parseProject(value, file.size);
  const assets = collectProjectAudio(project);
  if (assets.length) {
    const { checkProjectAssets } = await import('../timeline/assets');
    await checkProjectAssets(assets);
  }
  return project;
}
