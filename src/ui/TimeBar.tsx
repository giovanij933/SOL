/**
 * Time controls: reverse, play/pause, slower/faster, now, and a date-time jump (UTC).
 * Reads only the clock snapshot from the store (changes on user action, not per frame).
 */

import { useState, type FormEvent } from 'react';
import { Instant } from '@/core/time';
import { CLOCK_RANGE, formatRate } from '@/sim/clock';
import { Icon } from './icons';
import { useApp, useAppState, useTelemetryRescan } from './context';

export function TimeBar() {
  const app = useApp();
  const clock = useAppState((s) => s.clock);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  useTelemetryRescan([editing]);

  const rateLabel = clock.paused ? 'Paused' : formatRate(clock.rate);
  const reversed = clock.rate < 0;

  const openEditor = () => {
    setValue(app.clock.instant.toIsoUtc().slice(0, 19).replace('T', ' '));
    setError(null);
    setEditing(true);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    try {
      const iso = value.trim().replace(' ', 'T');
      const instant = Instant.fromIso(/Z$|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
      if (instant.secondsSince(CLOCK_RANGE.min) < 0 || instant.secondsSince(CLOCK_RANGE.max) > 0) {
        setError('Choose a date between 1600 and 2400.');
        return;
      }
      app.jumpTo(instant);
      setEditing(false);
    } catch {
      setError('Use YYYY-MM-DD HH:MM:SS (UTC).');
    }
  };

  return (
    <div className="timebar glass" role="group" aria-label="Time controls" data-chrome>
      <button
        type="button"
        className={`tb-btn${reversed ? ' is-warn' : ''}`}
        onClick={() => app.clock.reverse()}
        aria-pressed={reversed}
        title="Reverse time (R)"
      >
        <Icon name="reverse" />
        <span className="sr-only">Reverse time</span>
      </button>
      <button
        type="button"
        className="tb-btn"
        onClick={() => app.clock.stepRate(-1)}
        title="Slower (,)"
      >
        <Icon name="slower" />
        <span className="sr-only">Slower</span>
      </button>
      <button
        type="button"
        className="tb-btn tb-play"
        onClick={() => app.clock.togglePause()}
        title={clock.paused ? 'Play (Space)' : 'Pause (Space)'}
      >
        <Icon name={clock.paused ? 'play' : 'pause'} size={20} />
        <span className="sr-only">{clock.paused ? 'Play' : 'Pause'}</span>
      </button>
      <button
        type="button"
        className="tb-btn"
        onClick={() => app.clock.stepRate(1)}
        title="Faster (.)"
      >
        <Icon name="faster" />
        <span className="sr-only">Faster</span>
      </button>
      <span
        className={`tb-rate mono${reversed || Math.abs(clock.rate) > 1 ? ' is-warn' : ''}`}
        aria-live="polite"
      >
        {rateLabel}
      </span>
      <span className="tb-sep" aria-hidden="true" />
      {editing ? (
        <form className="tb-jump" onSubmit={submit}>
          <label className="sr-only" htmlFor="tb-date">
            Jump to date and time (UTC)
          </label>
          <input
            id="tb-date"
            className="mono"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'tb-date-error' : undefined}
            onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
          />
          <button type="submit" className="tb-text">
            Go
          </button>
          {error && (
            <span id="tb-date-error" className="tb-error" role="alert">
              {error}
            </span>
          )}
        </form>
      ) : (
        <button type="button" className="tb-date mono" onClick={openEditor} title="Jump to a date">
          {/* In place of the date on the narrowest phones, where the clock shows it. */}
          <Icon name="calendar" />
          <span className="tb-date-row">
            <span data-tm="utc-date" />
            <span className="tb-time" data-tm="utc-time" />
            <span className="tb-zone">UTC</span>
          </span>
        </button>
      )}
      <button
        type="button"
        className={`tb-text tb-now${clock.live ? ' is-live' : ''}`}
        onClick={() => app.clock.now()}
        title="Back to now (N)"
        aria-pressed={clock.live}
      >
        <span className="live-dot" aria-hidden="true" />
        Now
      </button>
    </div>
  );
}
