/**
 * Text on the sky (DOM): the constellations' names and the compass points. Each item has a
 * direction; the scene maps it to the screen each frame (`SkyTextProjector`), and items are
 * placed in rank order, skipping any that would overlap a body's label or an item placed
 * before. Positions go straight to `style.transform`: no React in the frame loop (ADR-0005).
 * Display only: the texts are not picked.
 */

import type { Vec3 } from '@/core/math/vec3';

/** [x0, y0, x1, y1], CSS pixels. */
export type Rect = [number, number, number, number];

export interface SkyTextItem {
  readonly text: string;
  /** Unit vector in the frame the projector expects. */
  readonly dir: Vec3;
  /** Placed first when items collide: lower first. */
  readonly rank: number;
}

/** Where a direction falls on screen (CSS px), or null if it is not to be shown. */
export type SkyTextProjector = (dir: Vec3) => { x: number; y: number } | null;

interface Placed {
  readonly item: SkyTextItem;
  readonly el: HTMLDivElement;
  width: number;
  shown: boolean;
}

const HEIGHT = 14;
const GAP = 4;

export class SkyTextLayer {
  private items: Placed[] = [];
  /** Where each shown item was placed this frame (CSS px), in placement order. */
  readonly placed: { readonly text: string; readonly rect: Rect }[] = [];

  /**
   * `anchor`: 'centre' centres the text on its point; 'above' sets it just above (a compass
   * point standing on the horizon).
   */
  constructor(
    private readonly container: HTMLElement,
    private readonly className: string,
    private readonly anchor: 'centre' | 'above',
  ) {}

  setItems(items: readonly SkyTextItem[]): void {
    for (const p of this.items) p.el.remove();
    this.items = [...items]
      .sort((a, b) => a.rank - b.rank)
      .map((item) => {
        const el = document.createElement('div');
        el.className = this.className;
        el.textContent = item.text;
        el.setAttribute('aria-hidden', 'true');
        // Under the bodies' labels, which come later in the container.
        this.container.prepend(el);
        return { item, el, width: 0, shown: false };
      });
  }

  /**
   * Place the items for a frame. `project` null hides them all; `avoid` are rectangles
   * already taken (the bodies' labels); an item is shown only whole within `width` ×
   * `height` (CSS px), never cut by the screen's edge.
   */
  update(
    project: SkyTextProjector | null,
    avoid: readonly Rect[] = [],
    width = Infinity,
    height = Infinity,
  ): void {
    this.placed.length = 0;
    const taken: Rect[] = [...avoid];
    for (const p of this.items) {
      const at = project ? project(p.item.dir) : null;
      let show = at !== null;
      if (at) {
        if (p.width === 0) p.width = p.el.offsetWidth || 7 * p.item.text.length;
        const x0 = at.x - p.width / 2;
        const y0 = this.anchor === 'centre' ? at.y - HEIGHT / 2 : at.y - HEIGHT - GAP;
        const rect: Rect = [x0, y0, x0 + p.width, y0 + HEIGHT];
        show =
          rect[0] >= 0 &&
          rect[1] >= 0 &&
          rect[2] <= width &&
          rect[3] <= height &&
          !taken.some((q) => rect[0] < q[2] && rect[2] > q[0] && rect[1] < q[3] && rect[3] > q[1]);
        if (show) {
          taken.push(rect);
          this.placed.push({ text: p.item.text, rect });
          p.el.style.transform = `translate3d(${x0.toFixed(1)}px, ${y0.toFixed(1)}px, 0)`;
        }
      }
      if (show !== p.shown) {
        p.shown = show;
        p.el.classList.toggle('is-visible', show);
      }
    }
  }
}
