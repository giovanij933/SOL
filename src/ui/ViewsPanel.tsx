/**
 * Views: share what is on screen as a link, keep views on this device, and open curated
 * moments. A link and a saved view hold the same thing (sim/viewState.ts); the two boxes say
 * whether the time and the place go with them.
 */

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { OrreryApp } from '@/app/app';
import { loadSavedViews, newViewId, storeSavedViews, type SavedView } from '@/app/savedViews';
import { MOMENTS, momentView, type Moment } from '@/sim/moments';
import { actions } from '@/sim/store';
import { decodeView, encodeView, formatQuery, type ViewState } from '@/sim/viewState';
import { useApp, useAppState } from './context';
import { formatDateTime } from './format';
import { Icon } from './icons';
import { useModalFocus } from './useModalFocus';

/** The view as a link to this page (the renderer switches and `debug` left out). */
function shareLink(app: OrreryApp, time: boolean, place: boolean): string {
  const url = new URL(location.href);
  url.search = formatQuery(encodeView(app.captureView({ time, place })));
  url.hash = '';
  return url.href;
}

function bodyName(app: OrreryApp, id: string | undefined): string {
  return id && app.world.has(id) ? app.world.get(id).body.name : 'Orrery';
}

function utcLabel(ms: number): string {
  const d = formatDateTime(ms, 'UTC');
  return `${d.date} ${d.time.slice(0, 5)} UTC`;
}

/** "Saturn · lock · 2026-12-13 12:00 UTC"; "Sky from Rome · Jupiter · now". */
function describeView(app: OrreryApp, v: ViewState, placeName?: string): string {
  const when = v.instant ? utcLabel(v.instant.toUnixMs()) : 'the present';
  if (v.mode === 'sky') {
    const from = placeName ? `Sky from ${placeName}` : 'Sky';
    return v.focus && v.focus !== 'earth'
      ? `${from} · ${bodyName(app, v.focus)} · ${when}`
      : `${from} · ${when}`;
  }
  return `${bodyName(app, v.focus)} · ${v.mode ?? 'orbit'} · ${when}`;
}

export function ViewsPanel() {
  const app = useApp();
  const titleId = useId();
  const dialog = useModalFocus<HTMLDivElement>();
  // Focus comes into the dialog (V again or Escape closes it; Tab reaches its controls).
  useEffect(() => dialog.current?.focus(), [dialog]);
  const [saved, setSaved] = useState<SavedView[]>(loadSavedViews);
  const [kept, setKept] = useState(true);
  const close = () => actions.setPanel(app.store, 'views', false);
  const update = (next: SavedView[]) => {
    setSaved(next);
    setKept(storeSavedViews(next));
  };
  const open = (v: ViewState, label?: SavedView['place']) => {
    app.applyView(v, label);
    close();
  };
  return (
    <div
      className="search-backdrop place-backdrop"
      onPointerDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        ref={dialog}
        className="views glass"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        // Escape closes it from any of its fields too, where the app's keys do not reach.
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          close();
        }}
      >
        <div className="info-head">
          <h2 id={titleId}>Views</h2>
          <button type="button" className="icon-btn" onClick={close}>
            <Icon name="close" />
            <span className="sr-only">Close</span>
          </button>
        </div>
        <ThisView onSave={(v) => update([v, ...saved])} />
        <section className="views-section" aria-labelledby={`${titleId}-saved`}>
          <h3 id={`${titleId}-saved`} className="micro">
            Saved on this device
          </h3>
          {!kept && (
            <p className="place-error" role="alert">
              This browser would not keep them: they last until the page closes.
            </p>
          )}
          {saved.length === 0 ? (
            <p className="views-empty">Views you save are kept here, on this device only.</p>
          ) : (
            <ul className="views-list" data-testid="saved-views">
              {saved.map((s) => {
                const v = decodeView(new URLSearchParams(s.query)).state;
                return (
                  <li key={s.id}>
                    <button type="button" className="views-open" onClick={() => open(v, s.place)}>
                      <span className="views-name">{s.name}</span>
                      <span className="views-meta">{describeView(app, v, s.place?.name)}</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => update(saved.filter((x) => x.id !== s.id))}
                    >
                      <Icon name="close" size={16} />
                      <span className="sr-only">Delete {s.name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section className="views-section" aria-labelledby={`${titleId}-moments`}>
          <h3 id={`${titleId}-moments`} className="micro">
            Moments
          </h3>
          <ul className="views-list views-moments" data-testid="moments">
            {MOMENTS.map((m) => (
              <MomentItem key={m.id} moment={m} onOpen={() => open(momentView(m), m.place)} />
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function MomentItem({ moment, onOpen }: { moment: Moment; onOpen: () => void }) {
  return (
    <li>
      <button type="button" className="views-open" onClick={onOpen}>
        <span className="views-name">
          {moment.title}
          <span className="views-when"> · {moment.when}</span>
        </span>
        <span className="views-summary">{moment.summary}</span>
        {moment.provisional && (
          <span className="views-provisional">Orbit provisional: not yet checked against JPL.</span>
        )}
      </button>
    </li>
  );
}

function ThisView({ onSave }: { onSave: (v: SavedView) => void }) {
  const app = useApp();
  const live = useAppState((s) => s.clock.live);
  const sky = useAppState((s) => s.cameraMode === 'sky');
  const place = useAppState((s) => s.place);
  // The device's position, or one typed in, may be the user's home: it goes into a link
  // only when they tick it. Other places (a city, a link's) go with a view of the sky.
  const personal = place.source === 'device' || place.source === 'manual';
  const [withTime, setWithTime] = useState(!live);
  const [withPlace, setWithPlace] = useState(sky && !personal);
  const [link, setLink] = useState(() => shareLink(app, !live, sky && !personal));
  const [status, setStatus] = useState('');
  const [name, setName] = useState(() =>
    describeView(
      app,
      app.captureView({ time: !live, place: sky && !personal }),
      sky && !personal ? place.name : undefined,
    ),
  );
  const linkRef = useRef<HTMLInputElement>(null);
  const timeMs = app.clock.instant.toUnixMs();

  const refresh = (time = withTime, where = withPlace) => {
    const l = shareLink(app, time, where);
    setLink(l);
    setStatus('');
    return l;
  };
  const copy = async () => {
    const l = refresh();
    try {
      await navigator.clipboard.writeText(l);
      setStatus('Link copied.');
    } catch {
      linkRef.current?.select();
      setStatus('Select the link and copy it (Ctrl C, or ⌘C on a Mac).');
    }
  };
  const share = async () => {
    const l = refresh();
    try {
      await navigator.share({ title: 'Orrery', url: l });
    } catch {
      // Cancelled, or the system could not share: the link is still here to copy.
    }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    const view = app.captureView({ time: withTime, place: withPlace });
    onSave({
      id: newViewId(),
      name: name.trim() || describeView(app, view, withPlace ? place.name : undefined),
      savedAtMs: Date.now(),
      query: formatQuery(encodeView(view)),
      ...(withPlace ? { place: { name: place.name, detail: place.detail } } : {}),
    });
    setStatus('Saved.');
  };

  return (
    <section className="views-section views-this" aria-label="This view">
      <fieldset className="views-options">
        <legend className="micro">This view, with</legend>
        <label>
          <input
            type="checkbox"
            checked={withTime}
            onChange={(e) => {
              setWithTime(e.target.checked);
              refresh(e.target.checked, withPlace);
            }}
          />
          <span>
            the time, {utcLabel(timeMs)}
            <span className="views-hint">
              {withTime ? '' : ' · without it, the present when opened'}
            </span>
          </span>
        </label>
        <label>
          <input
            type="checkbox"
            checked={withPlace}
            onChange={(e) => {
              setWithPlace(e.target.checked);
              refresh(withTime, e.target.checked);
            }}
          />
          <span>
            the place, {place.name}
            <span className="views-hint">
              {withPlace
                ? ''
                : personal
                  ? ' · your own position: left out unless ticked'
                  : ' · without it, the place of whoever opens it'}
            </span>
          </span>
        </label>
      </fieldset>
      <div className="views-link">
        <input
          ref={linkRef}
          readOnly
          value={link}
          aria-label="Link to this view"
          onFocus={(e) => e.target.select()}
          data-testid="share-link"
        />
        <button type="button" className="tool glass" onClick={() => void copy()}>
          Copy
        </button>
        {typeof navigator.share === 'function' && (
          <button type="button" className="tool glass" onClick={() => void share()}>
            Share…
          </button>
        )}
      </div>
      <form className="views-save" onSubmit={save}>
        <input
          aria-label="Name for the saved view"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="tool glass">
          Save
        </button>
      </form>
      <p className="views-status" role="status">
        {status}
      </p>
    </section>
  );
}
