import { existsSync, readFileSync } from "node:fs";
import type { Painter, Glyph } from "../render/canvas.ts";
import { argb, type Color } from "../render/color.ts";
import { TrueTypeFont } from "./ttf.ts";

const SYSTEM_FONTS = [
  "C:\\Windows\\Fonts\\segoeui.ttf",
  "C:\\Windows\\Fonts\\arial.ttf",
  "/System/Library/Fonts/Supplemental/Arial.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
];

// Tried in order for characters the main font lacks. Fonts without TrueType outlines are skipped.
const FALLBACKS = [
  ...["seguisym.ttf", "seguiemj.ttf", "msyh.ttc", "msgothic.ttc", "malgun.ttf", "Nirmala.ttf"].map((f) => `C:\\Windows\\Fonts\\${f}`),
  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
];

export class Font {
  private sizes = new Map<number, Map<number, Glyph>>();
  private glyphCount = 0;
  private widths = new Map<string, number>();
  // size, then width, then text: looking up never copies the text into a new key.
  private wrapped = new Map<number, Map<number, Map<string, string[]>>>();
  private wrappedCount = 0;
  private chars = new Map<number, { ttf: TrueTypeFont; id: number; advance: number }>();
  private fallbacks = new Map<string, TrueTypeFont | null>();
  private constructor(private ttf: TrueTypeFont) {}

  static load(path?: string): Font {
    const found = path ?? process.env.BEARY_FONT ?? SYSTEM_FONTS.find((p) => existsSync(p));
    if (!found) throw new Error("No system font found. Pass { font: 'path/to/font.ttf' } or set BEARY_FONT.");
    return new Font(new TrueTypeFont(readFileSync(found)));
  }

  private unit(size: number) { return size / this.ttf.unitsPerEm; }

  private fallback(path: string): TrueTypeFont | null {
    let f = this.fallbacks.get(path);
    if (f === undefined) {
      try { f = new TrueTypeFont(readFileSync(path)); } catch { f = null; }
      this.fallbacks.set(path, f);
    }
    return f;
  }

  /** Which font and glyph draw a character; advance is in the main font's units. */
  private char(codepoint: number) {
    let c = this.chars.get(codepoint);
    if (!c) {
      let ttf = this.ttf, id = ttf.glyphIndex(codepoint);
      for (let i = 0; !id && i < FALLBACKS.length; i++) {
        const other = this.fallback(FALLBACKS[i]!), found = other?.glyphIndex(codepoint);
        if (other && found) { ttf = other; id = found; }
      }
      this.chars.set(codepoint, (c = { ttf, id, advance: (ttf.advance(id) * this.ttf.unitsPerEm) / ttf.unitsPerEm }));
    }
    return c;
  }

  lineHeight(size: number) { return Math.ceil((this.ttf.ascent - this.ttf.descent) * this.unit(size) * 1.1); }

  measure(text: string, size: number): number {
    let units = this.widths.get(text);
    if (units === undefined) {
      units = 0;
      for (let i = 0; i < text.length; i++) {
        const cp = text.codePointAt(i)!;
        if (cp > 0xffff) i++;
        units += this.char(cp).advance;
      }
      if (this.widths.size > 20000) this.widths.clear();
      this.widths.set(text, units);
    }
    return units * this.unit(size);
  }

  /** Greedy word wrap; words wider than the line are split. */
  wrap(text: string, size: number, maxWidth: number): string[] {
    let bySize = this.wrapped.get(size);
    if (!bySize) this.wrapped.set(size, (bySize = new Map()));
    let byText = bySize.get(maxWidth);
    if (!byText) bySize.set(maxWidth, (byText = new Map()));
    let cached = byText.get(text);
    if (!cached) {
      cached = this.breakLines(text, size, maxWidth);
      if (++this.wrappedCount > 5000) {
        this.wrapped.clear();
        this.wrappedCount = 1;
        this.wrapped.set(size, new Map([[maxWidth, byText]]));
        byText.clear();
      }
      byText.set(text, cached);
    }
    return cached;
  }

  private breakLines(text: string, size: number, maxWidth: number): string[] {
    const lines: string[] = [];
    for (const paragraph of text.split("\n")) {
      let line = "";
      for (const word of paragraph.split(/(?<= )/)) {
        if (this.measure((line + word).trimEnd(), size) <= maxWidth) { line += word; continue; }
        if (line) lines.push(line.trimEnd());
        line = "";
        for (const ch of word) {
          if (line && ch !== " " && this.measure(line + ch, size) > maxWidth) { lines.push(line); line = ""; }
          line += ch;
        }
      }
      lines.push(line.trimEnd());
    }
    return lines;
  }

  /** [start, end) of each visual line of editable text; every character stays addressable. */
  lineRanges(text: string, size: number, maxWidth: number): [number, number][] {
    const lines: [number, number][] = [];
    let start = 0, space = -1, width = 0;
    for (let i = 0; i < text.length; ) {
      const cp = text.codePointAt(i)!, next = i + (cp > 0xffff ? 2 : 1);
      if (cp === 10) {
        lines.push([start, i]);
        start = next; space = -1; width = 0; i = next;
        continue;
      }
      const w = this.char(cp).advance * this.unit(size);
      if (width + w > maxWidth && i > start && cp !== 32) {
        const cut = space > start ? space : i;
        lines.push([start, cut]);
        start = cut; space = -1; width = this.measure(text.slice(cut, i), size);
        continue;
      }
      width += w;
      if (cp === 32) space = next;
      i = next;
    }
    lines.push([start, text.length]);
    return lines;
  }

  /** Draws one line; x, y is the top-left of the line box in layout units. */
  draw(canvas: Painter, text: string, x: number, y: number, size: number, color: Color) {
    const k = canvas.scale, px = size * k, c = argb(color);
    const baseline = Math.round(y * k + (this.lineHeight(size) * k - (this.ttf.ascent - this.ttf.descent) * this.unit(px)) / 2 + this.ttf.ascent * this.unit(px));
    if (this.glyphCount > 4000) { this.sizes.clear(); this.glyphCount = 0; }
    let cache = this.sizes.get(px);
    if (!cache) this.sizes.set(px, (cache = new Map()));
    const scale = this.unit(px);
    let pen = x * k;
    for (let i = 0; i < text.length; i++) {
      const cp = text.codePointAt(i)!;
      if (cp > 0xffff) i++;
      const { ttf, id, advance } = this.char(cp);
      let g = cache.get(cp);
      if (!g) {
        cache.set(cp, (g = ttf.rasterize(id, px)));
        this.glyphCount++;
      }
      canvas.glyph(g, Math.round(pen), baseline, c);
      pen += advance * scale;
    }
  }
}
