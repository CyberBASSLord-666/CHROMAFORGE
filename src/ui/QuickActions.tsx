import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';

export interface WorkspaceAction {
  label: string;
  keywords: string;
  scope: string;
  run(): void;
  shortcut?: string;
}
export function QuickActions({ actions }: { actions: WorkspaceAction[] }) {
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
    field.current?.focus();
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
          results[0]?.run();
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
      </div>
    </div>
  );
}
