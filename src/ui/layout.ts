import type { Rect } from "../render/canvas.ts";
import { intersect } from "../render/canvas.ts";
import type { Font } from "../text/font.ts";
import type { Node, Style } from "./node.ts";

export interface Laid {
  node: Node;
  key: string;
  rect: Rect;
  /** Visible region: rect limited by every ancestor. */
  clip: Rect;
  children: Laid[];
  lines?: string[];
  /** Height of scroll content, including padding. */
  content?: number;
}
export interface ScrollState { offset: number; atBottom: boolean }

export const DEFAULT_SIZE = 14;
export const INPUT_PAD = 12;

const linesOf = (text: string) => (text.indexOf("\n") < 0 ? [text] : text.split("\n"));
const pad = (s: Style): [number, number] => (Array.isArray(s.padding) ? s.padding : [s.padding ?? 0, s.padding ?? 0]);

export class Layout {
  constructor(private font: Font, private scrolls: Map<string, ScrollState>) {}

  // Each level of a tree asks about its whole subtree again, so remember the answers for one frame.
  private widths = new Map<Node, number>();
  private heights = new Map<Node, { width: number; height: number }>();

  /** Call before arranging a new frame. */
  begin() {
    this.widths.clear();
    this.heights.clear();
  }

  private width(n: Node): number {
    if (n.style.width !== undefined) return n.style.width;
    if (n.kind !== "box") return this.measureWidth(n);
    let w = this.widths.get(n);
    if (w === undefined) this.widths.set(n, (w = this.measureWidth(n)));
    return w;
  }

  private measureWidth(n: Node): number {
    if (n.kind === "text") {
      let widest = 0;
      for (const line of linesOf(n.text)) widest = Math.max(widest, this.font.measure(line, n.style.size ?? DEFAULT_SIZE));
      return Math.ceil(widest);
    }
    if (n.kind === "input") return 200;
    if (n.kind !== "box") return 0;
    const kids = n.children.map((c) => this.width(c));
    const gaps = (n.style.gap ?? 0) * Math.max(0, kids.length - 1);
    const inner = n.dir === "row" ? kids.reduce((a, b) => a + b, gaps) : Math.max(0, ...kids);
    return inner + pad(n.style)[1] * 2;
  }

  private height(n: Node, width: number): number {
    if (n.style.height !== undefined) return n.style.height;
    if (n.kind !== "box") return this.measureHeight(n, width);
    const hit = this.heights.get(n);
    if (hit && hit.width === width) return hit.height;
    const height = this.measureHeight(n, width);
    this.heights.set(n, { width, height });
    return height;
  }

  private measureHeight(n: Node, width: number): number {
    if (n.kind === "text") {
      const size = n.style.size ?? DEFAULT_SIZE;
      const lines = n.style.wrap ? this.font.wrap(n.text, size, width).length : linesOf(n.text).length;
      return lines * this.font.lineHeight(size);
    }
    if (n.kind === "input") {
      const size = n.style.size ?? DEFAULT_SIZE;
      const lines = n.style.multiline ? Math.min(n.style.maxLines ?? 6, this.font.lineRanges(n.style.value, size, width - INPUT_PAD * 2).length) : 1;
      return lines * this.font.lineHeight(size) + 20;
    }
    if (n.kind !== "box") return 0;
    const [pv, ph] = pad(n.style), inner = Math.max(0, width - ph * 2);
    const gaps = (n.style.gap ?? 0) * Math.max(0, n.children.length - 1);
    if (n.dir === "row") {
      const widths = this.rowWidths(n.children, inner - gaps);
      return Math.max(0, ...n.children.map((c, i) => this.height(c, widths[i]!))) + pv * 2;
    }
    const stretch = (n.style.align ?? "stretch") === "stretch";
    return n.children.reduce((sum, c) => sum + this.height(c, Math.min(c.style.maxWidth ?? Infinity, c.style.width ?? (stretch ? inner : Math.min(inner, this.width(c))))), gaps) + pv * 2;
  }

  private rowWidths(children: Node[], available: number): number[] {
    const widths = children.map((c) => Math.min(c.style.maxWidth ?? Infinity, c.style.width ?? (c.style.grow ? c.style.minWidth ?? 0 : Math.max(c.style.minWidth ?? 0, this.width(c)))));
    const free = available - widths.reduce((a, b) => a + b, 0);
    const grow = children.reduce((a, c) => a + (c.style.width === undefined ? c.style.grow ?? 0 : 0), 0);
    if (free > 0 && grow > 0) {
      return widths.map((w, i) => Math.min(children[i]!.style.maxWidth ?? Infinity, w + (children[i]!.style.width === undefined ? (free * (children[i]!.style.grow ?? 0)) / grow : 0)));
    }
    if (free < 0) { // shrink the children that have no fixed width
      const flexible = widths.reduce((a, w, i) => a + (children[i]!.style.width === undefined ? w : 0), 0);
      return widths.map((w, i) => (children[i]!.style.width === undefined && flexible > 0 ? Math.max(children[i]!.style.minWidth ?? 0, w + (free * w) / flexible) : w));
    }
    return widths;
  }

  private scrollOffset(key: string, overflow: number, stick?: boolean): number {
    const limit = Math.max(0, overflow);
    let state = this.scrolls.get(key);
    if (!state) this.scrolls.set(key, (state = { offset: 0, atBottom: !!stick }));
    state.offset = stick && state.atBottom ? limit : Math.max(0, Math.min(state.offset, limit));
    return state.offset;
  }

  arrange(node: Node, rect: Rect, clip: Rect, key: string): Laid {
    const laid: Laid = { node, key, rect, clip: intersect(clip, rect), children: [] };
    if (node.kind === "text") {
      const size = node.style.size ?? DEFAULT_SIZE;
      laid.lines = node.style.wrap ? this.font.wrap(node.text, size, rect.w) : linesOf(node.text);
    }
    if (node.kind === "virtual") {
      const { count, itemHeight, stickToBottom, render } = node.style;
      laid.content = count * itemHeight;
      const offset = this.scrollOffset(key, laid.content - rect.h, stickToBottom);
      const end = Math.min(count, Math.ceil((offset + rect.h) / itemHeight));
      for (let i = Math.floor(offset / itemHeight); i < end; i++) {
        const child = render(i), r = { x: rect.x, y: rect.y + i * itemHeight - offset, w: rect.w, h: itemHeight };
        laid.children.push(this.arrange(child, r, laid.clip, `${key}/${child.style.id ?? i}`));
      }
      return laid;
    }
    if (node.kind !== "box" || !node.children.length) return laid;

    const s = node.style, row = node.dir === "row", [pv, ph] = pad(s), kids = node.children;
    const inner = { x: rect.x + ph, y: rect.y + pv, w: Math.max(0, rect.w - ph * 2), h: Math.max(0, rect.h - pv * 2) };
    const align = s.align ?? "stretch", gap = s.gap ?? 0, gaps = gap * (kids.length - 1);
    const fit = (size: number, limit: number) => (align === "stretch" ? limit : Math.min(size, limit));

    let mains: number[], crosses: number[];
    if (row) {
      mains = this.rowWidths(kids, inner.w - gaps);
      crosses = kids.map((c, i) => c.style.height ?? (align === "stretch" ? inner.h : Math.min(inner.h, this.height(c, mains[i]!))));
    } else {
      crosses = kids.map((c) => Math.min(c.style.maxWidth ?? Infinity, c.style.width ?? fit(align === "stretch" ? 0 : this.width(c), inner.w)));
      mains = kids.map((c, i) => c.style.height ?? (c.style.grow && !node.scroll ? 0 : this.height(c, crosses[i]!)));
      const free = inner.h - gaps - mains.reduce((a, b) => a + b, 0);
      const grow = kids.reduce((a, c) => a + (c.style.height === undefined ? c.style.grow ?? 0 : 0), 0);
      if (!node.scroll && free > 0 && grow > 0) {
        mains = mains.map((m, i) => m + (kids[i]!.style.height === undefined ? (free * (kids[i]!.style.grow ?? 0)) / grow : 0));
      }
    }

    const used = mains.reduce((a, b) => a + b, gaps), space = (row ? inner.w : inner.h) - used;
    let cursor = row ? inner.x : inner.y, between = gap;
    if (node.scroll) {
      laid.content = used + pv * 2;
      cursor -= this.scrollOffset(key, laid.content - rect.h, node.stick);
    } else if (space > 0) {
      if (s.justify === "center") cursor += space / 2;
      else if (s.justify === "end") cursor += space;
      else if (s.justify === "between" && kids.length > 1) between += space / (kids.length - 1);
    }

    kids.forEach((child, i) => {
      const main = mains[i]!, cross = crosses[i]!;
      const room = (row ? inner.h : inner.w) - cross;
      const shift = align === "center" ? room / 2 : align === "end" ? room : 0;
      const r = row
        ? { x: cursor, y: inner.y + shift, w: main, h: cross }
        : { x: inner.x + shift, y: cursor, w: cross, h: main };
      laid.children.push(this.arrange(child, r, laid.clip, `${key}/${child.style.id ?? i}`));
      cursor += main + between;
    });
    return laid;
  }
}
