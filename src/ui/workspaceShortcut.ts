export function workspaceShortcut(e: KeyboardEvent, code: 'KeyK' | 'KeyS') {
  return e.code === code && (e.metaKey || e.ctrlKey) &&
    !e.isComposing && !e.repeat && !e.altKey && !e.shiftKey;
}
