/**
 * Cmd/Ctrl+K search: a combobox over every body (names, designations, kinds, tags, parents).
 * Arrow keys move, Enter flies, Escape closes.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Body } from '@/catalog';
import { actions } from '@/sim/store';
import { useApp } from './context';
import { Icon } from './icons';
import { useModalFocus } from './useModalFocus';

interface Hit {
  readonly body: Body;
  readonly score: number;
}

export function rankBodies(
  bodies: readonly Body[],
  query: string,
  parentName: (b: Body) => string,
): Hit[] {
  const q = query.trim().toLowerCase();
  const hits: Hit[] = [];
  for (const body of bodies) {
    if (body.kind === 'barycentre') continue;
    if (!q) {
      hits.push({ body, score: body.importance });
      continue;
    }
    const name = body.name.toLowerCase();
    const fields = [
      body.id,
      body.designation?.toLowerCase() ?? '',
      body.kind,
      ...(body.tags ?? []),
      parentName(body).toLowerCase(),
    ];
    let score = 0;
    if (name === q) score = 100;
    else if (name.startsWith(q)) score = 60;
    else if (name.split(/[\s/–-]+/).some((w) => w.startsWith(q))) score = 45;
    else if (name.includes(q)) score = 30;
    else if (fields.some((f) => f.startsWith(q))) score = 20;
    else if (fields.some((f) => f.includes(q))) score = 10;
    if (score > 0) hits.push({ body, score: score + body.importance });
  }
  return hits.sort((a, b) => b.score - a.score);
}

export function Search() {
  const app = useApp();
  const dialog = useModalFocus<HTMLDivElement>();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const catalog = app.catalog;
  const parentName = useCallback(
    (b: Body) => (b.parent && catalog.has(b.parent) ? catalog.get(b.parent).name : ''),
    [catalog],
  );
  const hits = useMemo(
    () => rankBodies(catalog.bodies, query, parentName).slice(0, 12),
    [catalog, query, parentName],
  );

  useEffect(() => input.current?.focus(), []);

  const close = () => actions.setPanel(app.store, 'search', false);
  const choose = (id: string) => {
    close();
    app.flyTo(id);
  };

  return (
    <div className="search-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={dialog}
        className="search glass"
        role="dialog"
        aria-modal="true"
        aria-label="Search bodies"
      >
        <div className="search-field">
          <Icon name="search" />
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={hits[active] ? `${listId}-${hits[active].body.id}` : undefined}
            aria-autocomplete="list"
            placeholder="Fly to… planet, moon, comet"
            value={query}
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, hits.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === 'Enter' && hits[active]) {
                e.preventDefault();
                choose(hits[active].body.id);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                close();
              }
            }}
          />
          <kbd className="kbd">esc</kbd>
        </div>
        <ul id={listId} role="listbox" className="search-list" aria-label="Results">
          {hits.map((h, i) => (
            <li
              key={h.body.id}
              id={`${listId}-${h.body.id}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'is-active' : undefined}
              onPointerEnter={() => setActive(i)}
              onClick={() => choose(h.body.id)}
            >
              <span
                className="swatch"
                style={{ background: h.body.render.color }}
                aria-hidden="true"
              />
              <span className="search-name">{h.body.name}</span>
              <span className="search-meta">
                {h.body.designation && h.body.designation !== h.body.name
                  ? `${h.body.designation} · `
                  : ''}
                {h.body.kind.replace('-', ' ')}
                {h.body.parent && h.body.parent !== 'sun' ? ` of ${parentName(h.body)}` : ''}
              </span>
            </li>
          ))}
          {hits.length === 0 && <li className="search-empty">No body matches “{query}”.</li>}
        </ul>
      </div>
    </div>
  );
}
