// GPU painter: every shape is textured triangles from one atlas, submitted through SDL_RenderGeometry.
import { ptr, type Pointer } from "bun:ffi";
import type { SdlLib } from "../platform/window.ts";
import { argb, type Color } from "./color.ts";
import {
  fillCoverage, intersect, roundRectDistance, shadowCoverage, strokeCoverage, toDevice,
  type Glyph, type Image, type Painter, type Paint, type Rect,
} from "./canvas.ts";

const ATLAS = 2048;
const FLOATS = 8; // x, y, r, g, b, a, u, v
const BYTE = 1 / 255;
const TEXEL = 1 / ATLAS;
const ARGB8888 = 0x16362004;

interface Slot { x: number; y: number }
/** A nine-slice coverage mask: corners are copied, the middle texel is stretched. */
interface Mask extends Slot { size: number; margin: number; hollow: boolean }
export interface FrameStats { drawCalls: number; quads: number }

export class GpuPainter implements Painter {
  width = 1;
  height = 1;
  scale = 1;
  stats: FrameStats = { drawCalls: 0, quads: 0 };
  private atlas!: Pointer;
  private masks = new Map<string, Mask>();
  private glyphs = new Map<Glyph, Slot>();
  private xs = new Float64Array(4);
  private ys = new Float64Array(4);
  private us = new Float64Array(6);
  private vs = new Float64Array(6);
  private images = new Map<Image, { tex: Pointer; version: number; used: boolean }>();
  private shelfX = 0;
  private shelfY = 0;
  private shelfH = 0;
  private white: Slot = { x: 0, y: 0 };
  private vertices = new Float32Array(4096 * 4 * FLOATS);
  private indices = new Int32Array(4096 * 6);
  private vertexCount = 0;
  private indexCount = 0;
  private clips: Rect[] = [];
  private clipRect: Rect = { x: 0, y: 0, w: 1, h: 1 };
  private rect = new Int32Array(4);

  constructor(private sdl: SdlLib, private renderer: Pointer) {
    this.createAtlas();
  }

  private texture(w: number, h: number, linear: boolean): Pointer {
    const tex = this.sdl.SDL_CreateTexture(this.renderer, ARGB8888, 0, w, h);
    if (!tex) throw new Error(`SDL_CreateTexture failed: ${this.sdl.SDL_GetError()}`);
    this.sdl.SDL_SetTextureScaleMode(tex, linear ? 1 : 0);
    this.sdl.SDL_SetTextureBlendMode(tex, 1); // alpha blend both the atlas and images
    return tex as Pointer;
  }

  private createAtlas() {
    this.atlas = this.texture(ATLAS, ATLAS, false);
    this.resetAtlas();
  }

  private resetAtlas() {
    this.masks.clear();
    this.glyphs.clear();
    this.shelfX = this.shelfY = this.shelfH = 0;
    this.white = this.store(3, 3, new Uint32Array(9).fill(0xffffffff));
  }

  /** Recreates GPU resources after the device was lost. */
  reset() {
    this.sdl.SDL_DestroyTexture(this.atlas);
    for (const i of this.images.values()) this.sdl.SDL_DestroyTexture(i.tex);
    this.images.clear();
    this.createAtlas();
  }

  private upload(tex: Pointer, x: number, y: number, w: number, h: number, pixels: Uint32Array) {
    this.rect.set([x, y, w, h]);
    this.sdl.SDL_UpdateTexture(tex, ptr(this.rect), ptr(pixels), w * 4);
  }

  /** Shelf allocation. When the atlas fills up, pending triangles are drawn and it starts over. */
  private store(w: number, h: number, pixels: Uint32Array): Slot {
    if (this.shelfX + w > ATLAS) { this.shelfY += this.shelfH + 1; this.shelfX = this.shelfH = 0; }
    if (this.shelfY + h > ATLAS) {
      this.flush();
      this.resetAtlas();
      return this.store(w, h, pixels);
    }
    const slot = { x: this.shelfX, y: this.shelfY };
    this.upload(this.atlas, slot.x, slot.y, w, h, pixels);
    this.shelfX += w + 1;
    this.shelfH = Math.max(this.shelfH, h);
    return slot;
  }

  resize(width: number, height: number, scale: number) {
    this.width = width;
    this.height = height;
    this.scale = scale;
  }

  clear(color: Color) {
    const c = argb(color);
    this.clips = [];
    this.clipRect = { x: 0, y: 0, w: this.width, h: this.height };
    this.vertexCount = this.indexCount = 0;
    this.stats = { drawCalls: 0, quads: 0 };
    for (const i of this.images.values()) i.used = false;
    this.sdl.SDL_SetRenderDrawColor(this.renderer, (c >>> 16) & 255, (c >>> 8) & 255, c & 255, 255);
    this.sdl.SDL_RenderClear(this.renderer);
  }

  /** Submits what is left and drops textures of images that were not drawn. */
  end() {
    this.flush();
    for (const [image, t] of this.images) {
      if (t.used) continue;
      this.sdl.SDL_DestroyTexture(t.tex);
      this.images.delete(image);
    }
  }

  // Clipping is done on the CPU so that clip changes never break the batch.
  pushClip(r: Rect) {
    this.clips.push(this.clipRect);
    this.clipRect = intersect(this.clipRect, toDevice(r, this.scale));
  }

  popClip() {
    this.clipRect = this.clips.pop() ?? this.clipRect;
  }

  private flush() {
    if (!this.indexCount) return;
    this.submit(this.atlas, this.vertices, this.vertexCount, this.indices, this.indexCount);
    this.vertexCount = this.indexCount = 0;
  }

  private submit(tex: Pointer, v: Float32Array, nv: number, i: Int32Array, ni: number) {
    this.sdl.SDL_RenderGeometry(this.renderer, tex, ptr(v), nv, ptr(i), ni);
    this.stats.drawCalls++;
  }

  /** An axis-aligned quad; u/v are atlas texels. `top` and `bottom` are ARGB colors. */
  private quad(x0: number, y0: number, x1: number, y1: number, u0: number, v0: number, u1: number, v1: number, top: number, bottom = top) {
    const c = this.clipRect;
    const cx0 = Math.max(x0, c.x), cy0 = Math.max(y0, c.y), cx1 = Math.min(x1, c.x + c.w), cy1 = Math.min(y1, c.y + c.h);
    if (cx1 <= cx0 || cy1 <= cy0) return;
    const du = (u1 - u0) / (x1 - x0), dv = (v1 - v0) / (y1 - y0);
    const a = u0 + (cx0 - x0) * du, b = u0 + (cx1 - x0) * du, s = v0 + (cy0 - y0) * dv, t = v0 + (cy1 - y0) * dv;
    let hi = top, lo = bottom;
    if (top !== bottom) {
      const at = (y: number) => mixColor(top, bottom, (y - y0) / (y1 - y0));
      hi = at(cy0);
      lo = at(cy1);
    }
    if ((this.vertexCount + 4) * FLOATS > this.vertices.length) this.grow();
    this.emit(cx0, cy0, cx1, cy1, a, s, b, t, hi, lo);
  }

  private emit(x0: number, y0: number, x1: number, y1: number, u0: number, v0: number, u1: number, v1: number, top: number, bottom: number) {
    if ((this.vertexCount + 4) * FLOATS > this.vertices.length) this.grow();
    const v = this.vertices, i = this.indices, n = this.vertexCount, k = this.indexCount;
    let o = n * FLOATS;
    let r = ((top >>> 16) & 255) * BYTE, g = ((top >>> 8) & 255) * BYTE, b = (top & 255) * BYTE, a = (top >>> 24) * BYTE;
    const s0 = u0 * TEXEL, t0 = v0 * TEXEL, s1 = u1 * TEXEL, t1 = v1 * TEXEL;
    v[o++] = x0; v[o++] = y0; v[o++] = r; v[o++] = g; v[o++] = b; v[o++] = a; v[o++] = s0; v[o++] = t0;
    v[o++] = x1; v[o++] = y0; v[o++] = r; v[o++] = g; v[o++] = b; v[o++] = a; v[o++] = s1; v[o++] = t0;
    if (bottom !== top) { r = ((bottom >>> 16) & 255) * BYTE; g = ((bottom >>> 8) & 255) * BYTE; b = (bottom & 255) * BYTE; a = (bottom >>> 24) * BYTE; }
    v[o++] = x1; v[o++] = y1; v[o++] = r; v[o++] = g; v[o++] = b; v[o++] = a; v[o++] = s1; v[o++] = t1;
    v[o++] = x0; v[o++] = y1; v[o++] = r; v[o++] = g; v[o++] = b; v[o++] = a; v[o++] = s0; v[o++] = t1;
    i[k] = n; i[k + 1] = n + 1; i[k + 2] = n + 2; i[k + 3] = n; i[k + 4] = n + 2; i[k + 5] = n + 3;
    this.vertexCount = n + 4;
    this.indexCount = k + 6;
    this.stats.quads++;
  }

  private grow() {
    const v = new Float32Array(this.vertices.length * 2), i = new Int32Array(this.indices.length * 2);
    v.set(this.vertices);
    i.set(this.indices);
    this.vertices = v;
    this.indices = i;
  }

  private mask(radius: number, spread: number, key: string, coverage: (d: number) => number): Mask {
    let m = this.masks.get(key);
    if (m) return m;
    const pad = Math.ceil(spread), margin = pad + Math.ceil(Math.max(radius, spread)) + 1;
    const size = margin * 2 + 1, c = size / 2, half = c - pad - radius;
    const pixels = new Uint32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const a = Math.round(255 * coverage(roundRectDistance(x + 0.5, y + 0.5, c, c, half, half, radius)));
        pixels[y * size + x] = ((a << 24) | 0xffffff) >>> 0;
      }
    }
    const slot = this.store(size, size, pixels);
    m = { x: slot.x, y: slot.y, size, margin, hollow: pixels[margin * size + margin]! >>> 24 === 0 };
    this.masks.set(key, m);
    return m;
  }

  private shape(box: Rect, radius: number, spread: number, paint: Paint, kind: string, coverage: (d: number) => number) {
    if (box.w <= 0 || box.h <= 0) return;
    const from = argb(typeof paint === "string" ? paint : paint.from);
    const to = typeof paint === "string" ? from : argb(paint.to);
    const pad = Math.ceil(spread);
    const x0 = box.x - pad, y0 = box.y - pad, x1 = box.x + box.w + pad, y1 = box.y + box.h + pad;
    const c = this.clipRect;
    if (x1 <= c.x || y1 <= c.y || x0 >= c.x + c.w || y0 >= c.y + c.h) return;
    const colorAt = (y: number) => (from === to ? from : mixColor(from, to, (y - box.y) / box.h));
    // Very large radii and blurs are capped so the mask always fits the atlas.
    const rad = Math.min(radius, box.w / 2, box.h / 2, 480);
    if (rad <= 0 && spread === 0 && coverage === fillCoverage) {
      const u = this.white.x + 1.5, v = this.white.y + 1.5;
      return this.quad(x0, y0, x1, y1, u, v, u, v, colorAt(y0), colorAt(y1));
    }
    const m = this.mask(rad, spread, `${kind}:${rad}:${spread}`, coverage);
    const left = Math.min(m.margin, Math.floor((x1 - x0) / 2)), right = Math.min(m.margin, x1 - x0 - left);
    const up = Math.min(m.margin, Math.floor((y1 - y0) / 2)), down = Math.min(m.margin, y1 - y0 - up);
    // Nine slices, written into reused buffers so that a shape allocates no arrays.
    const xs = this.xs, ys = this.ys, us = this.us, vs = this.vs, mid = m.margin + 0.5;
    xs[0] = x0; xs[1] = x0 + left; xs[2] = x1 - right; xs[3] = x1;
    ys[0] = y0; ys[1] = y0 + up; ys[2] = y1 - down; ys[3] = y1;
    us[0] = m.x; us[1] = m.x + left; us[2] = us[3] = m.x + mid; us[4] = m.x + m.size - right; us[5] = m.x + m.size;
    vs[0] = m.y; vs[1] = m.y + up; vs[2] = vs[3] = m.y + mid; vs[4] = m.y + m.size - down; vs[5] = m.y + m.size;
    for (let row = 0; row < 3; row++) {
      const top = colorAt(ys[row]!), bottom = colorAt(ys[row + 1]!);
      for (let col = 0; col < 3; col++) {
        if (row === 1 && col === 1 && m.hollow) continue;
        this.quad(xs[col]!, ys[row]!, xs[col + 1]!, ys[row + 1]!, us[col * 2]!, vs[row * 2]!, us[col * 2 + 1]!, vs[row * 2 + 1]!, top, bottom);
      }
    }
  }

  fillRect(r: Rect, paint: Paint, radius = 0) {
    this.shape(toDevice(r, this.scale), radius * this.scale, 0, paint, "f", fillCoverage);
  }

  strokeRect(r: Rect, color: Color, width = 1, radius = 0) {
    const t = Math.max(1, Math.round(width * this.scale));
    const rad = radius * this.scale;
    // The mask margin must cover the border thickness as well as the corner.
    this.shape(toDevice(r, this.scale), Math.max(rad, t), 0, color, `s${t}:${rad}`, strokeCoverage(t));
  }

  shadow(r: Rect, color: Color, blur: number, radius = 0, offsetY = 0) {
    const b = Math.min(480, Math.max(1, blur * this.scale));
    this.shape(toDevice({ ...r, y: r.y + offsetY }, this.scale), radius * this.scale, b, color, "h", shadowCoverage(b));
  }

  glyph(g: Glyph, x: number, y: number, color: number) {
    if (!g.w) return;
    const gx = x + g.left, gy = y + g.top, c = this.clipRect;
    if (gx + g.w <= c.x || gy + g.h <= c.y || gx >= c.x + c.w || gy >= c.y + c.h) return;
    let slot = this.glyphs.get(g);
    if (!slot) {
      if (g.w > ATLAS || g.h > ATLAS) return;
      const pixels = new Uint32Array(g.w * g.h);
      for (let i = 0; i < pixels.length; i++) pixels[i] = ((g.coverage[i]! << 24) | 0xffffff) >>> 0;
      slot = this.store(g.w, g.h, pixels);
      this.glyphs.set(g, slot);
    }
    const x1 = gx + g.w, y1 = gy + g.h;
    if (gx >= c.x && gy >= c.y && x1 <= c.x + c.w && y1 <= c.y + c.h) this.emit(gx, gy, x1, y1, slot.x, slot.y, slot.x + g.w, slot.y + g.h, color, color);
    else this.quad(gx, gy, x1, y1, slot.x, slot.y, slot.x + g.w, slot.y + g.h, color);
  }

  imageSize(r: Rect) {
    const d = toDevice(r, this.scale);
    return { w: d.w, h: d.h };
  }

  image(r: Rect, img: Image, radius = 0) {
    const box = toDevice(r, this.scale), clip = intersect(this.clipRect, box);
    if (!clip.w || !clip.h || !img.w || !img.h) return;
    let t = this.images.get(img);
    if (!t) this.images.set(img, (t = { tex: this.texture(img.w, img.h, true), version: -1, used: true }));
    if (t.version !== img.version) {
      this.upload(t.tex, 0, 0, img.w, img.h, img.pixels);
      t.version = img.version;
    }
    t.used = true;
    this.flush();
    const rad = Math.max(0, Math.min(radius * this.scale, box.w / 2, box.h / 2));
    const { vertices, indices } = roundedFan(box, rad);
    // The fan has its own anti-aliased fringe, so it needs alpha blending.
    this.sdl.SDL_SetTextureBlendMode(t.tex, 1);
    this.rect.set([clip.x, clip.y, clip.w, clip.h]);
    this.sdl.SDL_SetRenderClipRect(this.renderer, ptr(this.rect));
    this.submit(t.tex, vertices, vertices.length / FLOATS, indices, indices.length);
    this.sdl.SDL_SetRenderClipRect(this.renderer, null);
  }

  dispose() {
    for (const i of this.images.values()) this.sdl.SDL_DestroyTexture(i.tex);
    this.images.clear();
    this.sdl.SDL_DestroyTexture(this.atlas);
  }
}

function mixColor(a: number, b: number, t: number): number {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  const m = (s: number) => Math.round(((a >>> s) & 255) * (1 - k) + ((b >>> s) & 255) * k);
  return ((m(24) << 24) | (m(16) << 16) | (m(8) << 8) | m(0)) >>> 0;
}

/** Triangles for a textured rounded rect with a one-pixel soft edge. */
function roundedFan(box: Rect, rad: number) {
  const v: number[] = [], idx: number[] = [];
  const push = (x: number, y: number, alpha: number) => v.push(x, y, 1, 1, 1, alpha, (x - box.x) / box.w, (y - box.y) / box.h);
  if (rad <= 0) {
    for (const [x, y] of [[0, 0], [box.w, 0], [box.w, box.h], [0, box.h]]) push(box.x + x!, box.y + y!, 1);
    idx.push(0, 1, 2, 0, 2, 3);
  } else {
    const steps = Math.min(32, Math.ceil(rad / 2) + 3);
    const corners = [[box.x + box.w - rad, box.y + rad, -0.5], [box.x + box.w - rad, box.y + box.h - rad, 0],
                     [box.x + rad, box.y + box.h - rad, 0.5], [box.x + rad, box.y + rad, 1]];
    push(box.x + box.w / 2, box.y + box.h / 2, 1);
    for (const [cx, cy, start] of corners) {
      for (let s = 0; s <= steps; s++) {
        const a = (start! + (0.5 * s) / steps) * Math.PI, dx = Math.cos(a), dy = Math.sin(a);
        push(cx! + dx * (rad - 0.5), cy! + dy * (rad - 0.5), 1);
        push(cx! + dx * (rad + 0.5), cy! + dy * (rad + 0.5), 0);
      }
    }
    const n = 4 * (steps + 1);
    for (let i = 0; i < n; i++) {
      const a = 1 + i * 2, b = 1 + ((i + 1) % n) * 2;
      idx.push(0, a, b, a, a + 1, b + 1, a, b + 1, b);
    }
  }
  return { vertices: new Float32Array(v), indices: Int32Array.from(idx) };
}
