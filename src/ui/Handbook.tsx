import { useMemo, useRef, useState, type ReactNode } from 'react';
import handbook from '../../docs/HANDBOOK.md?raw';
import { BookOpen, Search } from 'lucide-react';
import { CHAPTER_TERMS, helpResults } from '../learn/search';
import { navigateResults } from '../learn/resultKeys';
import './handbook.css';

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g).map((piece, i) => {
    if (piece.startsWith('**')) return <strong key={i}>{piece.slice(2, -2)}</strong>;
    if (piece.startsWith('`')) return <code key={i}>{piece.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(piece);
    if (link)
      return /^https:\/\//.test(link[2]) ? (
        <a key={i} href={link[2]} rel="noreferrer" target="_blank">
          {link[1]}
        </a>
      ) : (
        link[1]
      );
    return piece;
  });
}
function body(lines: string[]) {
  const output: ReactNode[] = [];
  let line = 0;
  while (line < lines.length) {
    const key = line,
      text = lines[line++].trim();
    if (!text) continue;
    if (text.startsWith('### ')) {
      output.push(<h4 key={key}>{inline(text.slice(4))}</h4>);
      continue;
    }
    if (text.startsWith('```')) {
      const code = [];
      while (line < lines.length && !lines[line].startsWith('```')) code.push(lines[line++]);
      line++;
      output.push(
        <pre key={key}>
          <code>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }
    if (text.startsWith('|')) {
      const rows = [text];
      while (line < lines.length && lines[line].trim().startsWith('|'))
        rows.push(lines[line++].trim());
      const cells = (s: string) =>
        s
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => c.trim());
      output.push(
        <div className="hb-table" key={key}>
          <table>
            <thead>
              <tr>
                {cells(rows[0]).map((c, i) => (
                  <th key={i}>{inline(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(2).map((r, j) => (
                <tr key={j}>
                  {cells(r).map((c, i) => (
                    <td key={i}>{inline(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const list = /^(- |\d+\. )/.exec(text);
    if (list) {
      const numbered = list[1] !== '- ';
      const pattern = numbered ? /^\d+\. / : /^- /;
      const items = [text.replace(pattern, '')];
      while (line < lines.length) {
        const next = lines[line].trim();
        if (!pattern.test(next)) {
          if (!next && line + 1 < lines.length && pattern.test(lines[line + 1].trim())) {
            line++;
            continue;
          }
          break;
        }
        items.push(next.replace(pattern, ''));
        line++;
      }
      const Tag = numbered ? 'ol' : 'ul';
      output.push(
        <Tag key={key}>
          {items.map((x, k) => (
            <li key={k}>{inline(x)}</li>
          ))}
        </Tag>,
      );
      continue;
    }
    output.push(<p key={key}>{inline(text)}</p>);
  }
  return output;
}
const sections = handbook
  .split(/^## /m)
  .slice(1)
  .map((s, i) => {
    const [title, ...lines] = s.trim().split('\n');
    return {
      title: title.trim(),
      lines,
      index: i,
      search: (title + ' ' + lines.join(' ')).toLowerCase(),
    };
  });
export function Handbook({
  onLearn,
  initialQuery = '',
}: {
  onLearn: (query?: string) => void;
  initialQuery?: string;
}) {
  const nav = useRef<HTMLElement>(null);
  const article = useRef<HTMLHeadingElement>(null);
  const [query, setQuery] = useState(initialQuery),
    [chosen, setChosen] = useState(initialQuery.trim() ? -1 : 0);
  const matches = useMemo(
    () =>
      helpResults(sections, query, (s) => ({
        title: s.title,
        text: s.search,
        terms: CHAPTER_TERMS[s.title],
      })),
    [query],
  );
  const current = matches.find((s) => s.index === chosen) ?? matches[0];
  function readChapter(index: number) {
    setChosen(index);
    requestAnimationFrame(() => article.current?.focus());
  }
  return (
    <div className="hb-reader">
      <div className="hb-tools">
        <label>
          <Search size={16} />
          <input
            aria-label="Search handbook"
            type="search"
            placeholder="Find a topic, control or shortcut"
            value={query}
            maxLength={180}
            onChange={(e) => {
              setQuery(e.target.value);
              setChosen(-1);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && matches.length) {
                e.preventDefault();
                nav.current?.querySelector('button')?.focus();
              }
              if (e.key === 'Enter' && current) {
                e.preventDefault();
                readChapter(current.index);
              }
            }}
          />
        </label>
        <button onClick={() => onLearn(query.trim())}>
          <BookOpen size={16} />
          Interactive lessons
        </button>
      </div>
      {query.trim() && !!matches.length && (
        <p aria-live="polite" className="hb-match-count">
          {matches.length} matching {matches.length === 1 ? 'chapter' : 'chapters'}
        </p>
      )}
      <div className="hb-layout">
        <nav aria-label="Handbook chapters" ref={nav} onKeyDown={navigateResults}>
          {matches.map((s) => (
            <button
              key={s.index}
              aria-current={s === current ? 'page' : undefined}
              onClick={() => readChapter(s.index)}
            >
              {s.title}
            </button>
          ))}
        </nav>
        {current ? (
          <article key={current.index}>
            <h3 ref={article} tabIndex={-1}>
              {current.title}
            </h3>
            {body(current.lines)}
          </article>
        ) : (
          <p role="status">No matching chapter. Try “MIDI”, “pattern” or “Studio”.</p>
        )}
      </div>
    </div>
  );
}
