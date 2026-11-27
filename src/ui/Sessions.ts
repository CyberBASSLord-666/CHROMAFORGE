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
      /* Other saved sessions remain accessible if a single entry is damaged. */
    }
  }
  return entries.sort((a, b) => b.time - a.time);
}
export function readSession(id: string) {
  const raw = localStorage.getItem(PREFIX + id);
  if (!raw) throw Error('This session is no longer saved on this device.');
  return parseProject(JSON.parse(raw).project);
}
export function lastSession() {
  const id = localStorage.getItem(LAST);
  return id ? { id, project: readSession(id) } : null;
}
export function storeSession(project: Project, id: string) {
  const value = JSON.parse(exportProject(project));
  localStorage.setItem(PREFIX + id, JSON.stringify({ time: Date.now(), project: value }));
  try {
    localStorage.setItem(LAST, id);
  } catch {
    /* The session data is already durable. */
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
