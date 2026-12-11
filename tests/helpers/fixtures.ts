import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');

/** Load a JSON fixture from tests/fixtures. */
export function loadFixture<T>(relPath: string): T {
  return JSON.parse(readFileSync(join(FIXTURES, relPath), 'utf8')) as T;
}

export interface FixtureMeta {
  generator: string;
  source: string;
  generated: string;
}

/** Simple running statistics for reporting measured errors alongside tolerances. */
export class ErrorStats {
  max = 0;
  sum = 0;
  n = 0;
  worst: unknown = undefined;
  add(err: number, context?: unknown): void {
    const a = Math.abs(err);
    if (a > this.max) {
      this.max = a;
      this.worst = context;
    }
    this.sum += a;
    this.n++;
  }
  get mean(): number {
    return this.n ? this.sum / this.n : 0;
  }
  toString(): string {
    return `n=${this.n} max=${this.max.toExponential(3)} mean=${this.mean.toExponential(3)}`;
  }
  /** Print measured errors when ACCURACY_REPORT=1 (used to document tolerances). */
  report(label: string): this {
    if (process.env.ACCURACY_REPORT)
      console.info(
        `[accuracy] ${label}: ${this.toString()}` +
          (this.worst === undefined ? '' : ` worst=${JSON.stringify(this.worst)}`),
      );
    return this;
  }
}
