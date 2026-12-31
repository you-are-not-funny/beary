/** "#rgb", "#rrggbb" or "#rrggbbaa". */
export type Color = string;
const cache = new Map<string, number>();

/** Parses to a packed 0xAARRGGBB number. */
export function argb(color: Color): number {
  let v = cache.get(color);
  if (v !== undefined) return v;
  let h = color.slice(1);
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  if (color[0] !== "#" || !/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(h)) throw new Error(`Bad color: ${color}`);
  const a = h.length === 8 ? parseInt(h.slice(6), 16) : 255;
  v = ((a << 24) | parseInt(h.slice(0, 6), 16)) >>> 0;
  cache.set(color, v);
  return v;
}
