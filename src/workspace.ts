export type WorkspaceMode = 'instrument' | 'legacy';

/** Existing companion links continue to open the workspace that owns native routing. */
export function workspaceMode(address: { search: string; hash: string }): WorkspaceMode {
  return new URLSearchParams(address.search).get('workspace') === 'legacy' ||
    new URLSearchParams(address.hash.slice(1)).has('native') ? 'legacy' : 'instrument';
}

/** Keep the native workspace after its one-use launcher fragment is consumed. */
export function nativeWorkspaceURL(address: string): string {
  const url = new URL(address);
  if (new URLSearchParams(url.hash.slice(1)).has('native'))
    url.searchParams.set('workspace', 'legacy');
  return url.href;
}

export function workspaceURL(address: string, mode: WorkspaceMode): string {
  const url = new URL(address);
  url.searchParams.set('workspace', mode);
  url.hash = '';
  return url.href;
}

/** New-tab recovery keeps the current workspace without forwarding a native token. */
export function workspaceRecoveryURL(address: string): string {
  const url = new URL(address);
  return workspaceURL(url.href, workspaceMode(url));
}
