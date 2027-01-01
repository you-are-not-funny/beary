import { argb, type Color } from "./color.ts";

export interface Rect { x: number; y: number; w: number; h: number }
/** A solid color or a top-to-bottom gradient. */
export type Paint = Color | { from: Color; to: Color };
export interface Glyph { w: number; h: number; left: number; top: number; coverage: Uint8Array }

/** Pixels with their own size; bump `version` after changing them. */
export interface Image { pixels: Uint32Array; w: number; h: number; version: number }

/** What the UI draws through. Rects are in layout units; glyph positions are in pixels. */
export interface Painter {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  resize(width: number, height: number, scale: number): void;
  clear(color: Color): void;
  pushClip(r: Rect): void;
  popClip(): void;
  fillRect(r: Rect, paint: Paint, radius?: number): void;
  strokeRect(r: Rect, color: Color, width?: number, radius?: number): void;
  shadow(r: Rect, color: Color, blur: number, radius?: number, offsetY?: number): void;
  glyph(g: Glyph, x: number, y: number, color: number): void;
  image(r: Rect, image: Image, radius?: number): void;
  imageSize(r: Rect): { w: number; h: number };
}

/** Signed distance from a point to a rounded rect given its centre and inner half size. */
export function roundRectDistance(px: number, py: number, cx: number, cy: number, hx: number, hy: number, rad: number) {
  const qx = Math.abs(px - cx) - hx, qy = Math.abs(py - cy) - hy;
  const ox = qx > 0 ? qx : 0, oy = qy > 0 ? qy : 0;
  return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - rad;
}
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const fillCoverage = (d: number) => clamp01(0.5 - d);
export const strokeCoverage = (t: number) => (d: number) => clamp01(0.5 - d) - clamp01(0.5 - (d + t));
export const shadowCoverage = (b: number) => (d: number) => {
  const t = clamp01((b - d) / (2 * b));
  return t * t * (3 - 2 * t);
};

export function toDevice(r: Rect, k: number): Rect {
  const x = Math.round(r.x * k), y = Math.round(r.y * k);
  return { x, y, w: Math.round((r.x + r.w) * k) - x, h: Math.round((r.y + r.h) * k) - y };
}

export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
}

/**
 * Software canvas over an ARGB8888 buffer. Public methods take layout units;
 * `scale` converts them to pixels.
 */
export class Canvas implements Painter {
  pixels: Uint32Array;
  private clips: Rect[] = [];
  private clipRect: Rect;

  constructor(public width: number, public height: number, public scale = 1) {
    this.pixels = new Uint32Array(width * height);
    this.clipRect = { x: 0, y: 0, w: width, h: height };
  }

  private device(r: Rect): Rect { return toDevice(r, this.scale); }

  resize(width: number, height: number, scale: number) {
    this.scale = scale;
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.pixels = new Uint32Array(width * height);
    this.clipRect = { x: 0, y: 0, w: width, h: height };
    this.clips = [];
  }

  pushClip(r: Rect) {
    this.clips.push(this.clipRect);
    this.clipRect = intersect(this.clipRect, this.device(r));
  }

  popClip() {
    this.clipRect = this.clips.pop() ?? this.clipRect;
  }

  clear(color: Color) {
    this.pixels.fill((argb(color) | 0xff000000) >>> 0);
  }

  /** Blends color over one pixel; alpha is 0..255. Caller handles clipping. */
  private blend(i: number, color: number, alpha: number) {
    if (alpha >= 255) { this.pixels[i] = color | 0xff000000; return; }
    const d = this.pixels[i]!, na = 255 - alpha;
    // (y + 1 + (y >> 8)) >> 8 equals floor(y / 255) for every y that can occur here.
    let r = ((color >>> 16) & 255) * alpha + ((d >>> 16) & 255) * na + 127;
    let g = ((color >>> 8) & 255) * alpha + ((d >>> 8) & 255) * na + 127;
    let b = (color & 255) * alpha + (d & 255) * na + 127;
    r = (r + 1 + (r >> 8)) >> 8;
    g = (g + 1 + (g >> 8)) >> 8;
    b = (b + 1 + (b >> 8)) >> 8;
    this.pixels[i] = 0xff000000 | (r << 16) | (g << 8) | b;
  }

  private span(row: number, x0: number, x1: number, color: number, alpha: number) {
    if (x1 <= x0 || alpha <= 0) return;
    if (alpha >= 255) this.pixels.fill((color | 0xff000000) >>> 0, row + x0, row + x1);
    else for (let x = x0; x < x1; x++) this.blend(row + x, color, alpha);
  }

  /**
   * Paints a rounded-rectangle distance field. `coverage` maps signed distance to 0..1.
   * Only the left and right margins are evaluated per pixel; the middle of each row is one span.
   */
  private shape(box: Rect, radius: number, spread: number, paint: Paint, coverage: (d: number) => number) {
    if (box.w <= 0 || box.h <= 0) return;
    const rad = Math.max(0, Math.min(radius, box.w / 2, box.h / 2));
    const clip = this.clipRect;
    const x0 = Math.max(clip.x, Math.floor(box.x - spread)), x1 = Math.min(clip.x + clip.w, Math.ceil(box.x + box.w + spread));
    const y0 = Math.max(clip.y, Math.floor(box.y - spread)), y1 = Math.min(clip.y + clip.h, Math.ceil(box.y + box.h + spread));
    const hx = box.w / 2 - rad, hy = box.h / 2 - rad, cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    const margin = Math.ceil(Math.max(rad, spread) + 1);
    const from = argb(typeof paint === "string" ? paint : paint.from);
    const to = typeof paint === "string" ? from : argb(paint.to);
    for (let y = y0; y < y1; y++) {
      let color = from;
      if (from !== to) {
        const t = Math.max(0, Math.min(1, (y + 0.5 - box.y) / box.h));
        const mix = (s: number) => Math.round(((from >>> s) & 255) * (1 - t) + ((to >>> s) & 255) * t);
        color = ((mix(24) << 24) | (mix(16) << 16) | (mix(8) << 8) | mix(0)) >>> 0;
      }
      const alpha = color >>> 24, row = y * this.width;
      const at = (x: number) => Math.round(alpha * coverage(roundRectDistance(x + 0.5, y + 0.5, cx, cy, hx, hy, rad)));
      const left = Math.min(x1, Math.max(x0, Math.ceil(box.x + margin)));
      const right = Math.max(left, Math.min(x1, Math.floor(box.x + box.w - margin)));
      for (let x = x0; x < left; x++) { const a = at(x); if (a > 0) this.blend(row + x, color, a); }
      if (right > left) this.span(row, left, right, color, at(left));
      for (let x = right; x < x1; x++) { const a = at(x); if (a > 0) this.blend(row + x, color, a); }
    }
  }

  fillRect(r: Rect, paint: Paint, radius = 0) {
    this.shape(this.device(r), radius * this.scale, 0, paint, fillCoverage);
  }

  /** Border drawn inside the rectangle. */
  strokeRect(r: Rect, color: Color, width = 1, radius = 0) {
    const t = Math.max(1, Math.round(width * this.scale));
    this.shape(this.device(r), radius * this.scale, 0, color, strokeCoverage(t));
  }

  shadow(r: Rect, color: Color, blur: number, radius = 0, offsetY = 0) {
    const b = Math.max(1, blur * this.scale);
    const box = this.device({ ...r, y: r.y + offsetY });
    this.shape(box, radius * this.scale, b, color, shadowCoverage(b));
  }

  /** Draws an anti-aliased glyph mask. x and y are in pixels. */
  glyph(g: Glyph, x: number, y: number, color: number) {
    const clip = this.clipRect, gx = x + g.left, gy = y + g.top, alpha = color >>> 24;
    const x0 = Math.max(0, clip.x - gx), x1 = Math.min(g.w, clip.x + clip.w - gx);
    const y0 = Math.max(0, clip.y - gy), y1 = Math.min(g.h, clip.y + clip.h - gy);
    for (let row = y0; row < y1; row++) {
      for (let col = x0; col < x1; col++) {
        const c = g.coverage[row * g.w + col]!;
        if (c) this.blend((gy + row) * this.width + gx + col, color, alpha === 255 ? c : Math.round((c * alpha) / 255));
      }
    }
  }

  /** Draws straight-alpha ARGB pixels stretched to the rect, with rounded corners. */
  image(r: Rect, img: Image, radius = 0) {
    const box = this.device(r), clip = intersect(this.clipRect, box);
    const rad = Math.max(0, Math.min(radius * this.scale, box.w / 2, box.h / 2));
    for (let y = clip.y; y < clip.y + clip.h; y++) {
      const row = Math.floor(((y - box.y + 0.5) * img.h) / box.h) * img.w;
      for (let x = clip.x; x < clip.x + clip.w; x++) {
        // Square images need no distance maths, unless their edges fall between pixels.
        const cov = rad === 0 && Number.isInteger(box.x) && Number.isInteger(box.y) && Number.isInteger(box.w) && Number.isInteger(box.h)
          ? 1 : fillCoverage(roundRectDistance(x + 0.5, y + 0.5, box.x + box.w / 2, box.y + box.h / 2, box.w / 2 - rad, box.h / 2 - rad, rad));
        if (cov <= 0) continue;
        const p = img.pixels[row + Math.floor(((x - box.x + 0.5) * img.w) / box.w)]!;
        this.blend(y * this.width + x, p, Math.round(cov * (p >>> 24)));
      }
    }
  }

  /** Pixel size that `image` expects for a rect. */
  imageSize(r: Rect): { w: number; h: number } {
    const d = this.device(r);
    return { w: d.w, h: d.h };
  }
}
