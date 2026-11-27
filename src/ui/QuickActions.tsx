import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';

export interface WorkspaceAction {
  label: string;
  keywords: string;
  scope: string;
  run(): void;
  shortcut?: string;
}
export function QuickActions({ actions, onHelp }: { actions: WorkspaceAction[]; onHelp: (query: string) => void }) {
  const [query, setQuery] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const words = query.trim().toLowerCase().split(/\s+/);
  const results = actions.filter((a) =>
    words.every((word) =>
      (a.label + ' ' + a.scope + ' ' + a.keywords).toLowerCase().includes(word),
    ),
  );
  useEffect(() => {
    // Opening the parent dialog runs its native focus steps in the same commit.
    queueMicrotask(() => field.current?.focus());
  }, []);
  return (
    <div
      className="quick-actions"
      onKeyDown={(e) => {
        const buttons = Array.from(list.current?.querySelectorAll('button') ?? []);
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (!buttons.length) return;
          buttons[
            current < 0
              ? e.key === 'ArrowDown'
                ? 0
                : buttons.length - 1
              : (current + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
          ]?.focus();
        } else if (e.key === 'Enter' && document.activeElement === field.current) {
          e.preventDefault();
          if (results[0]) results[0].run();
          else if (query.trim()) onHelp(query.trim());
        }
      }}
    >
      <label>
        <Search size={16} />
        <input
          ref={field}
          type="search"
          aria-label="Search commands"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a control, lesson or workspace"
        />
      </label>
      <div ref={list}>
        {results.map((a) => (
          <button key={a.label} onClick={a.run}>
            <b>{a.label}</b>
            <small>{a.shortcut || a.scope}</small>
          </button>
        ))}
        {!results.length && <p role="status">No matching commands.</p>}
        {query.trim() && <button type="button" onClick={() => onHelp(query.trim())}>
          <b>Search the handbook for “{query.trim()}”</b><small>Help</small>
        </button>}
      </div>
    </div>
  );
}
