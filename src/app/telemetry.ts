/**
 * Telemetry: per-frame numbers written straight into DOM text nodes (ADR-0005).
 *
 * React renders the structure once with `data-tm="<key>"` placeholders; the frame loop calls
 * `set(key, text)` at a throttled rate. Writes are skipped when the text is unchanged, so the
 * DOM only mutates when a digit actually changes.
 */

export class Telemetry {
  private readonly values = new Map<string, string>();
  private elements = new Map<string, HTMLElement[]>();

  /** Re-scan the document for placeholders (after React mounts or a panel opens). */
  rescan(root: ParentNode = document): void {
    const map = new Map<string, HTMLElement[]>();
    root.querySelectorAll<HTMLElement>('[data-tm]').forEach((el) => {
      const key = el.dataset.tm!;
      const list = map.get(key);
      if (list) list.push(el);
      else map.set(key, [el]);
      const v = this.values.get(key);
      if (v !== undefined && el.textContent !== v) el.textContent = v;
    });
    this.elements = map;
  }

  set(key: string, text: string): void {
    if (this.values.get(key) === text) return;
    this.values.set(key, text);
    const els = this.elements.get(key);
    if (els) for (const el of els) if (el.isConnected) el.textContent = text;
  }

  get(key: string): string | undefined {
    return this.values.get(key);
  }
}
