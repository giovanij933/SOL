/**
 * Events worker: builds Today reports off the main thread. A report takes a fraction of a
 * second (the month's close passes come from scanning separations), too long for a frame.
 *
 * Only the latest request matters: one that arrives while another waits replaces it. Each
 * reply echoes its request's id, so the page can drop replies it no longer wants.
 */

import { todayReport, type TodayReport, type TodayRequest } from './today';

export interface TodayJob {
  readonly id: number;
  readonly request: TodayRequest;
}

export type TodayReply =
  | { readonly id: number; readonly report: TodayReport }
  | { readonly id: number; readonly error: string };

let pending: TodayJob | null = null;
let scheduled = false;

function run(): void {
  scheduled = false;
  const job = pending;
  pending = null;
  if (!job) return;
  let reply: TodayReply;
  try {
    reply = { id: job.id, report: todayReport(job.request) };
  } catch (e) {
    reply = { id: job.id, error: e instanceof Error ? e.message : String(e) };
  }
  postMessage(reply);
}

self.onmessage = (e: MessageEvent<TodayJob>) => {
  pending = e.data;
  if (scheduled) return;
  scheduled = true;
  // Let any requests already queued behind this one arrive first: only the last is built.
  setTimeout(run, 0);
};
