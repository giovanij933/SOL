/**
 * Curated moments (catalog/data/moments.json): views worth opening, each with what it shows
 * and where the claim comes from. Every claim is checked by tests/unit/moments.test.ts.
 */

import momentsJson from '@/catalog/data/moments.json';
import { decodeView, type PlaceLabel, type ViewState } from './viewState';

export interface Moment {
  readonly id: string;
  readonly title: string;
  /** The date as the list shows it. */
  readonly when: string;
  readonly summary: string;
  /** The name of the moment's place, when its view holds one. */
  readonly place?: PlaceLabel;
  /** The view, as link parameters. */
  readonly view: string;
  /** Key of the claim's source in catalog/data/sources.json. */
  readonly source: string;
  /** The view rests on provisional data (ADR-0007). */
  readonly provisional?: boolean;
}

export const MOMENTS: readonly Moment[] = (momentsJson as { moments: Moment[] }).moments;

/** The moment's view, as a link would open it. */
export function momentView(m: Moment): ViewState {
  return decodeView(new URLSearchParams(m.view)).state;
}
