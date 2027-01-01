import type { Glyph } from "../render/canvas.ts";

/** Minimal TrueType (glyf outlines) parser and anti-aliased rasterizer. */
export class TrueTypeFont {
  private v: DataView;
  private tables = new Map<string, number>();
  readonly unitsPerEm: number;
  readonly ascent: number;
  readonly descent: number;
  private longLoca: boolean;
  private numHMetrics: number;
  private numGlyphs: number;
  private cmap: (cp: number) => number;

  constructor(data: Uint8Array) {
    const v = (this.v = new DataView(data.buffer, data.byteOffset, data.byteLength));
    // A .ttc collection starts with a list of fonts; use the first.
    const start = v.getUint32(0) === 0x74746366 ? v.getUint32(12) : 0;
    const version = v.getUint32(start);
    if (version !== 0x00010000 && version !== 0x74727565) throw new Error("Not a TrueType (.ttf) font");
    for (let i = 0; i < v.getUint16(start + 4); i++) {
      const o = start + 12 + i * 16;
      this.tables.set(String.fromCharCode(...data.subarray(o, o + 4)), v.getUint32(o + 8));
    }
    for (const t of ["head", "hhea", "hmtx", "maxp", "loca", "glyf", "cmap"]) {
      if (!this.tables.has(t)) throw new Error(`Unsupported font: no ${t} table`);
    }
    const head = this.at("head"), hhea = this.at("hhea");
    this.unitsPerEm = v.getUint16(head + 18);
    this.longLoca = v.getInt16(head + 50) === 1;
    this.ascent = v.getInt16(hhea + 4);
    this.descent = v.getInt16(hhea + 6);
    this.numHMetrics = v.getUint16(hhea + 34);
    this.numGlyphs = v.getUint16(this.at("maxp") + 4);
    this.cmap = this.readCmap();
  }

  private at(tag: string) { return this.tables.get(tag)!; }

  private readCmap(): (cp: number) => number {
    const v = this.v, base = this.at("cmap");
    let f4 = 0, f12 = 0;
    for (let i = 0; i < v.getUint16(base + 2); i++) {
      const sub = base + v.getUint32(base + 8 + i * 8);
      const platform = v.getUint16(base + 4 + i * 8);
      if (platform !== 0 && platform !== 3) continue;
      if (v.getUint16(sub) === 4) f4 = sub;
      if (v.getUint16(sub) === 12) f12 = sub;
    }
    if (f12) return (cp) => {
      // Groups are sorted: binary search for the first one ending at or after cp.
      const count = v.getUint32(f12 + 12);
      let lo = 0, hi = count;
      while (lo < hi) { const mid = (lo + hi) >>> 1; if (v.getUint32(f12 + 20 + mid * 12) < cp) lo = mid + 1; else hi = mid; }
      for (let i = lo; i < count; i++) {
        const g = f12 + 16 + i * 12;
        if (cp >= v.getUint32(g) && cp <= v.getUint32(g + 4)) return v.getUint32(g + 8) + cp - v.getUint32(g);
      }
      return 0;
    };
    if (!f4) throw new Error("Unsupported font: no Unicode cmap");
    return (cp) => {
      const n = v.getUint16(f4 + 6) / 2;
      let lo = 0, hi = n;
      while (lo < hi) { const mid = (lo + hi) >>> 1; if (v.getUint16(f4 + 14 + mid * 2) < cp) lo = mid + 1; else hi = mid; }
      for (let i = lo; i < n; i++) {
        const start = v.getUint16(f4 + 16 + n * 2 + i * 2);
        if (cp < start) return 0;
        const delta = v.getUint16(f4 + 16 + n * 4 + i * 2);
        const rangeAt = f4 + 16 + n * 6 + i * 2, range = v.getUint16(rangeAt);
        if (!range) return (cp + delta) & 0xffff;
        const glyph = v.getUint16(rangeAt + range + (cp - start) * 2);
        return glyph ? (glyph + delta) & 0xffff : 0;
      }
      return 0;
    };
  }

  glyphIndex(codepoint: number) { return this.cmap(codepoint); }

  advance(glyph: number) {
    return this.v.getUint16(this.at("hmtx") + Math.min(glyph, this.numHMetrics - 1) * 4);
  }

  /** Outline as line segments [x0,y0,x1,y1,...] in font units. */
  private outline(glyph: number, m: number[], out: number[], depth = 0) {
    if (glyph >= this.numGlyphs || depth > 6) return;
    const v = this.v, loca = this.at("loca");
    const off = (i: number) => (this.longLoca ? v.getUint32(loca + i * 4) : v.getUint16(loca + i * 2) * 2);
    if (off(glyph + 1) <= off(glyph)) return; // empty glyph
    let p = this.at("glyf") + off(glyph);
    const contours = v.getInt16(p);
    p += 10;
    if (contours < 0) {
      let flags: number;
      do {
        flags = v.getUint16(p);
        const child = v.getUint16(p + 2);
        p += 4;
        let dx = 0, dy = 0;
        const words = flags & 1;
        if (flags & 2) {
          dx = words ? v.getInt16(p) : v.getInt8(p);
          dy = words ? v.getInt16(p + 2) : v.getInt8(p + 1);
        }
        p += words ? 4 : 2;
        let a = 1, b = 0, c = 0, d = 1;
        const f2 = () => { const n = v.getInt16(p) / 16384; p += 2; return n; };
        if (flags & 8) a = d = f2();
        else if (flags & 64) { a = f2(); d = f2(); }
        else if (flags & 128) { a = f2(); b = f2(); c = f2(); d = f2(); }
        const [A, B, C, D, E, F] = m as [number, number, number, number, number, number];
        this.outline(child, [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * dx + C * dy + E, B * dx + D * dy + F], out, depth + 1);
      } while (flags & 32);
      return;
    }
    const ends: number[] = [];
    for (let i = 0; i < contours; i++, p += 2) ends.push(v.getUint16(p));
    const count = contours ? ends[contours - 1]! + 1 : 0;
    p += 2 + v.getUint16(p);
    const flags: number[] = [];
    while (flags.length < count) {
      const f = v.getUint8(p++);
      flags.push(f);
      if (f & 8) for (let r = v.getUint8(p++); r > 0; r--) flags.push(f);
    }
    const coords = (short: number, same: number) => {
      const res: number[] = [];
      let value = 0;
      for (const f of flags) {
        if (f & short) value += f & same ? v.getUint8(p++) : -v.getUint8(p++);
        else if (!(f & same)) { value += v.getInt16(p); p += 2; }
        res.push(value);
      }
      return res;
    };
    const xs = coords(2, 16), ys = coords(4, 32);
    let first = 0;
    for (const end of ends) {
      const pts: { x: number; y: number; on: boolean }[] = [];
      for (let i = first; i <= end; i++) {
        pts.push({ x: m[0]! * xs[i]! + m[2]! * ys[i]! + m[4]!, y: m[1]! * xs[i]! + m[3]! * ys[i]! + m[5]!, on: (flags[i]! & 1) === 1 });
      }
      first = end + 1;
      if (pts.length < 2) continue;
      const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
      // Rotate so the walk starts on an on-curve point.
      const s = pts.findIndex((q) => q.on);
      const ring = s >= 0 ? [...pts.slice(s), ...pts.slice(0, s)] : [mid(pts[pts.length - 1]!, pts[0]!), ...pts];
      let cur = ring[0]!, ctrl: typeof cur | null = null;
      const emit = (to: typeof cur) => {
        if (!ctrl) out.push(cur.x, cur.y, to.x, to.y);
        else {
          let px = cur.x, py = cur.y;
          for (let i = 1; i <= 8; i++) {
            const t = i / 8, u = 1 - t;
            const x = u * u * cur.x + 2 * u * t * ctrl.x + t * t * to.x;
            const y = u * u * cur.y + 2 * u * t * ctrl.y + t * t * to.y;
            out.push(px, py, x, y);
            px = x; py = y;
          }
        }
        cur = to;
        ctrl = null;
      };
      for (let i = 1; i <= ring.length; i++) {
        const q = ring[i % ring.length]!;
        if (q.on) emit(q);
        else {
          if (ctrl) emit(mid(ctrl, q));
          ctrl = q;
        }
      }
    }
  }

  /** Coverage mask at `px` pixels per em. left/top are relative to the pen position on the baseline. */
  rasterize(glyph: number, px: number): Glyph {
    const s = px / this.unitsPerEm, seg: number[] = [];
    this.outline(glyph, [s, 0, 0, -s, 0, 0], seg);
    if (!seg.length) return { w: 0, h: 0, left: 0, top: 0, coverage: new Uint8Array(0) };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < seg.length; i += 2) {
      minX = Math.min(minX, seg[i]!); maxX = Math.max(maxX, seg[i]!);
      minY = Math.min(minY, seg[i + 1]!); maxY = Math.max(maxY, seg[i + 1]!);
    }
    const left = Math.floor(minX), top = Math.floor(minY);
    const w = Math.ceil(maxX) - left + 1, h = Math.ceil(maxY) - top + 1;
    const acc = new Float32Array(w * h + 2);
    // Signed-area accumulation: each edge deposits deltas whose prefix sum is pixel coverage.
    for (let i = 0; i < seg.length; i += 4) {
      let x0 = seg[i]! - left, y0 = seg[i + 1]! - top, x1 = seg[i + 2]! - left, y1 = seg[i + 3]! - top;
      if (y0 === y1) continue;
      let dir = 1;
      if (y0 > y1) { dir = -1; [x0, x1] = [x1, x0]; [y0, y1] = [y1, y0]; }
      const dxdy = (x1 - x0) / (y1 - y0);
      let x = x0;
      for (let y = Math.floor(y0); y < Math.min(h, Math.ceil(y1)); y++) {
        const row = y * w, dy = Math.min(y + 1, y1) - Math.max(y, y0);
        const next = x + dxdy * dy, d = dy * dir;
        const a = Math.max(0, Math.min(x, next)), b = Math.max(0, Math.max(x, next));
        const ai = Math.floor(a), bi = Math.ceil(b);
        if (bi <= ai + 1) {
          const mf = (a + b) / 2 - ai;
          acc[row + ai] = acc[row + ai]! + d - d * mf;
          acc[row + ai + 1] = acc[row + ai + 1]! + d * mf;
        } else {
          const inv = 1 / (b - a), af = a - ai, bf = b - bi + 1;
          const first = 0.5 * inv * (1 - af) * (1 - af), last = 0.5 * inv * bf * bf;
          acc[row + ai] = acc[row + ai]! + d * first;
          if (bi === ai + 2) acc[row + ai + 1] = acc[row + ai + 1]! + d * (1 - first - last);
          else {
            const second = inv * (1.5 - af);
            acc[row + ai + 1] = acc[row + ai + 1]! + d * (second - first);
            for (let xi = ai + 2; xi < bi - 1; xi++) acc[row + xi] = acc[row + xi]! + d * inv;
            const before = second + (bi - ai - 3) * inv;
            acc[row + bi - 1] = acc[row + bi - 1]! + d * (1 - before - last);
          }
          acc[row + bi] = acc[row + bi]! + d * last;
        }
        x = next;
      }
    }
    const coverage = new Uint8Array(w * h);
    let sum = 0;
    for (let i = 0; i < w * h; i++) {
      sum += acc[i]!;
      coverage[i] = Math.min(255, Math.round(Math.abs(sum) * 255));
    }
    return { w, h, left, top, coverage };
  }
}
