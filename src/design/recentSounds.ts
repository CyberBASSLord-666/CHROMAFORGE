export const RECENT_KEY = 'chromaforge.recent-sounds.v1';
const maximum = 32;
export function recentSounds(storage: Pick<Storage, 'getItem'> = localStorage): string[] {
  const saved = JSON.parse(storage.getItem(RECENT_KEY) ?? '[]') as unknown;
  return Array.isArray(saved)
    ? [
        ...new Set(
          saved.filter(
            (id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 96,
          ),
        ),
      ].slice(0, maximum)
    : [];
}
export function rememberSound(id: string, fallback: string[]): string[] {
  let current = fallback;
  try {
    current = recentSounds();
  } catch {
    /* This session still keeps its local history. */
  }
  const updated = [id, ...current.filter((p) => p !== id)].slice(0, maximum);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(updated));
  } catch {
    /* Private browsing and full storage can use memory. */
  }
  return updated;
}
