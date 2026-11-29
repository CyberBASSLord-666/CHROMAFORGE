import { useEffect, useMemo, useState } from 'react';
import './track-pages.css';

const PAGE_SIZE = 8;
type NamedTrack = { id: string; name: string; kind?: string };
const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** Keep only the visible strips and canvases mounted. Editing, transport and files use the full song. */
export function useTrackPages<T extends NamedTrack>(
  tracks: readonly T[],
  selectedId: string | undefined,
  workspace: string,
) {
  const selectedIndex = tracks.findIndex((track) => track.id === selectedId);
  const [options, setOptions] = useState(() => ({
    query: '',
    page: Math.max(0, Math.floor(selectedIndex / PAGE_SIZE)),
    selectedId,
    selectedIndex,
  }));
  const entries = useMemo(
    () =>
      tracks.map((track, i) => ({
        track,
        search: fold(`${i + 1} ${track.name} ${track.kind ?? 'audio'}`),
      })),
    [tracks],
  );
  const { query } = options;
  const matches = useMemo(() => {
    const terms = fold(query).trim().split(/\s+/).filter(Boolean);
    return entries.filter((entry) => terms.every((term) => entry.search.includes(term)));
  }, [query, entries]);
  const pages = Math.ceil(matches.length / PAGE_SIZE);
  const page = Math.max(0, Math.min(options.page, pages - 1));
  useEffect(() => {
    if (selectedId === options.selectedId && selectedIndex === options.selectedIndex) return;
    const match = matches.findIndex(({ track }) => track.id === selectedId);
    const index = match >= 0 ? match : tracks.findIndex((track) => track.id === selectedId);
    setOptions({
      query: match >= 0 ? query : '',
      page: Math.max(0, Math.floor(index / PAGE_SIZE)),
      selectedId,
      selectedIndex,
    });
  }, [
    selectedId,
    selectedIndex,
    options.selectedId,
    options.selectedIndex,
    matches,
    tracks,
    query,
  ]);
  if (tracks.length <= PAGE_SIZE) return { visible: tracks, controls: null };
  const start = page * PAGE_SIZE;
  const visible = matches.slice(start, start + PAGE_SIZE).map((entry) => entry.track);
  const move = (next: number) => setOptions({ query, page: next, selectedId, selectedIndex });
  return {
    visible,
    controls: (
      <nav className="track-pages" aria-label={workspace + ' track browser'}>
        <label>
          Find tracks
          <input
            type="search"
            aria-label={'Find ' + workspace + ' tracks'}
            placeholder="Name, number or type"
            value={query}
            onChange={(e) =>
              setOptions({ query: e.currentTarget.value, page: 0, selectedId, selectedIndex })
            }
          />
        </label>
        <span role="status">
          {matches.length
            ? `${start + 1}–${start + visible.length} of ${matches.length}`
            : 'No matching tracks'}
        </span>
        <button
          type="button"
          aria-label={'Previous ' + workspace + ' tracks'}
          disabled={page === 0}
          onClick={() => move(page - 1)}
        >
          Previous
        </button>
        <button
          type="button"
          aria-label={'Next ' + workspace + ' tracks'}
          disabled={page + 1 >= pages}
          onClick={() => move(page + 1)}
        >
          Next
        </button>
        {query && (
          <button
            type="button"
            onClick={() => setOptions({ query: '', page: 0, selectedId, selectedIndex })}
          >
            Show all tracks
          </button>
        )}
      </nav>
    ),
  };
}
