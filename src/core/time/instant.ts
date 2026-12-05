/**
 * `Instant`: an immutable moment in time. Canonical storage is TT as a two-part Julian
 * date; other scales are derived on demand and memoised.
 */

import { jdToUnixMs, unixMsToJD, parseIsoUtc, formatIsoUtc } from './calendar';
import { deltaT } from './deltaT';
import { addSeconds, daysBetween, SECONDS_PER_DAY, toMjd, type JulianDate } from './julian';
import { tdbToTt, ttToTdb, ttToTai, ttToUt1, ttToUtc, utcToTt } from './scales';

export class Instant {
  private _tdb?: JulianDate;
  private _utc?: JulianDate;
  private _ut1?: JulianDate;

  private constructor(readonly tt: JulianDate) {}

  static fromTT(tt: JulianDate): Instant {
    return new Instant(tt);
  }

  static fromTDB(tdb: JulianDate): Instant {
    const i = new Instant(tdbToTt(tdb));
    i._tdb = tdb;
    return i;
  }

  static fromUTC(utc: JulianDate): Instant {
    const i = new Instant(utcToTt(utc));
    i._utc = utc;
    return i;
  }

  static fromUnixMs(ms: number): Instant {
    return Instant.fromUTC(unixMsToJD(ms));
  }

  static fromDate(d: Date): Instant {
    return Instant.fromUnixMs(d.getTime());
  }

  static fromIso(iso: string): Instant {
    return Instant.fromUTC(parseIsoUtc(iso));
  }

  static now(): Instant {
    return Instant.fromUnixMs(Date.now());
  }

  get tdb(): JulianDate {
    return (this._tdb ??= ttToTdb(this.tt));
  }

  get utc(): JulianDate {
    return (this._utc ??= ttToUtc(this.tt));
  }

  get ut1(): JulianDate {
    return (this._ut1 ??= ttToUt1(this.tt));
  }

  get tai(): JulianDate {
    return ttToTai(this.tt);
  }

  /** ΔT = TT − UT1 at this instant, seconds. */
  get deltaT(): number {
    return deltaT(toMjd(this.tt));
  }

  toUnixMs(): number {
    return jdToUnixMs(this.utc);
  }

  toDate(): Date {
    return new Date(this.toUnixMs());
  }

  toIsoUtc(): string {
    return formatIsoUtc(this.utc);
  }

  /** Advance by SI seconds of TT. */
  plusSeconds(seconds: number): Instant {
    return new Instant(addSeconds(this.tt, seconds));
  }

  plusDays(days: number): Instant {
    return this.plusSeconds(days * SECONDS_PER_DAY);
  }

  /** this − other, in seconds of TT. */
  secondsSince(other: Instant): number {
    return daysBetween(this.tt, other.tt) * SECONDS_PER_DAY;
  }
}
