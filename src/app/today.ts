/**
 * Today reports for the panel (events/today.ts), built in the events worker. The panel calls
 * `update` every second with the place and the simulated instant; a new report is requested
 * only when the old one no longer describes them (see `needsReport`).
 *
 * There is no main-thread fallback: module workers run in every browser Orrery supports, and
 * computing here would pull the eclipse searches and the constellation boundaries into the
 * main bundle (48 kB). If the worker fails, the panel says so.
 */

import type { Place } from '@/core/place';
import type { TodayReport, TodayRequest } from '@/events/today';
import type { TodayJob, TodayReply } from '@/events/eventsWorker';
import type { AppStore } from '@/sim/store';

/** Events are listed this far ahead (days). */
export const AHEAD_DAYS = 30;
/** A report is rebuilt once the simulated instant has moved this far from its own (ms). */
export const REFRESH_MS = 3_600_000;

type Listener = () => void;

const TAB_KEY = 'orrery.infoTab.v1';

/** Open the right-hand panel on the tab last chosen on this device, and keep choosing it. */
export function persistTab(store: AppStore): () => void {
  try {
    const tab = localStorage.getItem(TAB_KEY);
    if (tab === 'body' || tab === 'today' || tab === 'chart') store.setState({ infoTab: tab });
  } catch {
    // Storage disabled: the first tab.
  }
  return store.subscribe((s, prev) => {
    if (s.infoTab === prev.infoTab) return;
    try {
      localStorage.setItem(TAB_KEY, s.infoTab);
    } catch {
      // Private browsing or storage full: kept for this visit only.
    }
  });
}

function samePlace(r: TodayRequest, p: Place): boolean {
  const o = r.observer;
  return (
    o.latDeg === p.latDeg &&
    o.lonDeg === p.lonDeg &&
    o.heightM === p.heightM &&
    r.timeZone === p.timeZone
  );
}

/**
 * Whether the last request no longer describes `place` at `atMs`: no request yet, another
 * place, the simulated instant an hour away from it, or (once its report is in) a new local
 * day, or past the dawn that ends its night. While a reply is awaited, only the first three
 * count, so a running clock does not queue a request every second.
 */
export function needsReport(
  last: TodayRequest | null,
  report: TodayReport | null,
  place: Place,
  atMs: number,
): boolean {
  if (!last || !samePlace(last, place)) return true;
  if (Math.abs(atMs - last.atMs) > REFRESH_MS) return true;
  if (!report || report.request !== last) return false;
  if (atMs < report.day.startMs || atMs >= report.day.endMs) return true;
  return report.night.kind === 'dark' && atMs >= report.night.endMs;
}

export class TodayService {
  private worker: Worker | null = null;
  private nextId = 1;
  private latestId = 0;
  private last: TodayRequest | null = null;
  private current: TodayReport | null = null;
  /** The worker could not run: no reports will come. */
  private failure: string | null = null;
  /** The last report failed (a bug): the next request may succeed. */
  private reportError: string | null = null;
  private readonly listeners = new Set<Listener>();

  /** The latest report received (possibly for an earlier request while one is pending). */
  readonly getReport = (): TodayReport | null => this.current;
  readonly getError = (): string | null => this.failure ?? this.reportError;

  readonly subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** True while the report held is older than the last request. */
  readonly getPending = (): boolean =>
    this.failure === null && this.last !== null && this.current?.request !== this.last;

  update(place: Place, atMs: number, aheadDays = AHEAD_DAYS): void {
    if (!needsReport(this.last, this.current, place, atMs)) return;
    const request: TodayRequest = {
      observer: { latDeg: place.latDeg, lonDeg: place.lonDeg, heightM: place.heightM },
      timeZone: place.timeZone,
      atMs,
      aheadDays,
    };
    this.last = request;
    const id = this.nextId++;
    this.latestId = id;
    this.ensureWorker()?.postMessage({ id, request } satisfies TodayJob);
    this.notify();
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.listeners.clear();
  }

  private ensureWorker(): Worker | null {
    if (this.worker || this.failure !== null) return this.worker;
    try {
      const worker = new Worker(new URL('../events/eventsWorker.ts', import.meta.url), {
        type: 'module',
        name: 'events',
      });
      worker.onmessage = (e: MessageEvent<TodayReply>) => this.receive(e.data);
      worker.onerror = (e) => {
        worker.terminate();
        this.worker = null;
        this.fail(`the calculations stopped (${e.message || 'worker error'})`);
      };
      this.worker = worker;
    } catch (e) {
      this.fail(`this browser could not start the calculations (${String(e)})`);
    }
    return this.worker;
  }

  private fail(message: string): void {
    console.error('Events worker:', message);
    this.failure = message;
    this.notify();
  }

  private receive(reply: TodayReply): void {
    if (reply.id !== this.latestId) return;
    if ('error' in reply) {
      console.error('Today report failed:', reply.error);
      this.reportError = reply.error;
    } else {
      // The worker's copy is structurally equal to the request sent; keep the original so
      // `pending` and `needsReport` can compare by identity.
      this.current = { ...reply.report, request: this.last ?? reply.report.request };
      this.reportError = null;
    }
    this.notify();
  }
}
