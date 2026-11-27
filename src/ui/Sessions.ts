import { exportProject, parseProject, type Project } from '../model';
const PREFIX = 'chromaforge.session.v1.',
  LAST = 'chromaforge.last-session';
export interface SessionEntry {
  id: string;
  name: string;
  time: number;
}
export function listSessions(): SessionEntry[] {
  const entries: SessionEntry[] = [];
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(PREFIX)) continue;
    try {
      const data = JSON.parse(localStorage.getItem(key)!);
      if (typeof data?.project?.name === 'string' && Number.isFinite(data.time))
        entries.push({ id: key.slice(PREFIX.length), name: data.project.name, time: data.time });
    } catch {
      /* A damaged entry does not hide other sessions. */
    }
  }
  return entries.sort((a, b) => b.time - a.time);
}
export function readSession(id: string) {
  const raw = localStorage.getItem(PREFIX + id);
  if (!raw) throw Error('This session is no longer saved on this device.');
  return parseProject(JSON.parse(raw).project);
}
export function lastSession(): { id: string; project: Project; recoveryMessage?: string } | null {
  const selected = localStorage.getItem(LAST);
  if (selected === '') return null; // The musician explicitly opened a new, unsaved session.
  if (selected) {
    try {
      return { id: selected, project: readSession(selected) };
    } catch {
      // The index may refer to a removed or damaged record. The other saves are independent.
    }
  }
  const candidates = listSessions();
  for (const { id } of candidates) {
    if (id === selected) continue;
    try {
      const project = readSession(id);
      return selected
        ? {
            id,
            project,
            recoveryMessage:
              'The previous session was unavailable. Restored “' + project.name + '”.',
          }
        : { id, project };
    } catch {
      // A valid envelope can still contain an unsupported or damaged project.
    }
  }
  if (selected || candidates.length)
    throw Error('No readable saved session was available to restore.');
  return null;
}
export function rememberSession(id: string | null): void {
  if (id !== null && !id.trim()) throw Error('Invalid session ID');
  localStorage.setItem(LAST, id ?? '');
}
export function storeSession(project: Project, id: string) {
  if (!id.trim()) throw Error('Invalid session ID');
  // exportProject has already validated and encoded this value. Embed the JSON
  // directly to avoid reparsing and re-encoding every note in a long take.
  const value = exportProject(project);
  localStorage.setItem(PREFIX + id, '{"time":' + Date.now() + ',"project":' + value + '}');
  try {
    rememberSession(id);
  } catch {
    // The project write succeeded. If the index could not be replaced (e.g. quota),
    // remove its stale value so startup falls back to the latest readable session.
    try {
      localStorage.removeItem(LAST);
    } catch {
      /* Storage became unavailable. */
    }
  }
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function fileStem(name: string) {
  return (
    name
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'Chromaforge'
  );
}
