import type { Image } from "./canvas.ts";

// Order in which a block's 64 coefficients are stored: along the diagonals, alternating direction.
const ZIGZAG = Array.from({ length: 64 }, (_, i) => i).sort((a, b) => {
  const da = (a >> 3) + (a & 7), db = (b >> 3) + (b & 7);
  return da - db || (da & 1 ? a - b : b - a);
});
// Indexed [position * 8 + frequency].
const COS = Float64Array.from({ length: 64 }, (_, i) => ((i & 7) === 0 ? Math.SQRT1_2 : 1) * Math.cos(((2 * (i >> 3) + 1) * (i & 7) * Math.PI) / 16));

interface Huffman { counts: Uint8Array; symbols: Uint8Array }
interface Component { id: number; h: number; v: number; q: number; dc: Huffman; ac: Huffman; pred: number; stride: number; data: Uint8ClampedArray }

/** Decodes a baseline JPEG (grayscale or YCbCr). Progressive files and EXIF rotation are not handled. */
export function decodeJpeg(b: Uint8Array): Image {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error("Not a JPEG file");
  const quant: Uint16Array[] = [], dc: Huffman[] = [], ac: Huffman[] = [], comps: Component[] = [];
  let w = 0, h = 0, restart = 0, o = 2;
  const u16 = (i: number) => (b[i]! << 8) | b[i + 1]!;
  for (;;) {
    while (b[o] === 0xff) o++;
    const marker = b[o++];
    if (marker === undefined || marker === 0xd9) throw new Error("Truncated JPEG");
    const end = o + u16(o);
    let p = o + 2;
    if (end > b.length) throw new Error("Truncated JPEG");
    if (marker === 0xdb) {
      while (p < end) {
        const info = b[p++]!, table = new Uint16Array(64);
        for (let i = 0; i < 64; i++) { table[i] = info >> 4 ? u16(p) : b[p]!; p += info >> 4 ? 2 : 1; }
        quant[info & 15] = table;
      }
    } else if (marker === 0xc4) {
      while (p < end) {
        const info = b[p++]!, counts = b.subarray(p, (p += 16));
        const total = counts.reduce((a, c) => a + c, 0);
        (info >> 4 ? ac : dc)[info & 15] = { counts, symbols: b.subarray(p, (p += total)) };
      }
    } else if (marker === 0xc0 || marker === 0xc1) {
      h = u16(p + 1); w = u16(p + 3);
      const n = b[p + 5]!;
      if (b[p] !== 8 || (n !== 1 && n !== 3) || !w || !h || w * h > 1 << 26) throw new Error("Unsupported JPEG");
      for (let i = 0; i < n; i++) {
        const c = p + 6 + i * 3;
        comps.push({ id: b[c]!, h: b[c + 1]! >> 4, v: b[c + 1]! & 15, q: b[c + 2]!, pred: 0, stride: 0, dc: undefined!, ac: undefined!, data: undefined! });
      }
    } else if (marker >= 0xc2 && marker <= 0xcf && marker !== 0xc8) throw new Error("Unsupported JPEG: progressive or arithmetic coding");
    else if (marker === 0xdd) restart = u16(p);
    else if (marker === 0xda) {
      if (b[p] !== comps.length || !comps.length) throw new Error("Unsupported JPEG scan");
      for (let i = 0; i < comps.length; i++) {
        const c = comps.find((k) => k.id === b[p + 1 + i * 2])!;
        c.dc = dc[b[p + 2 + i * 2]! >> 4]!;
        c.ac = ac[b[p + 2 + i * 2]! & 15]!;
      }
      o = end;
      break;
    }
    o = end;
  }

  let bits = 0, left = 0;
  const bit = () => {
    if (!left) {
      bits = b[o] ?? 0;
      // FF 00 is a literal FF. Any other marker ends the data, so feed zeros.
      if (bits === 0xff) { if (b[o + 1] === 0) o += 2; else bits = 0; } else o++;
      left = 8;
    }
    return (bits >> --left) & 1;
  };
  const decode = (t: Huffman) => {
    let code = 0, first = 0, index = 0;
    for (let len = 0; len < 16; len++) {
      code |= bit();
      const count = t.counts[len]!;
      if (code - first < count) return t.symbols[index + code - first]!;
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Error("Bad JPEG data");
  };
  const extend = (n: number) => {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | bit();
    return n && v < 1 << (n - 1) ? v - (1 << n) + 1 : v;
  };

  // A single component is never interleaved, whatever its sampling factors say.
  if (comps.length === 1) comps[0]!.h = comps[0]!.v = 1;
  const hmax = Math.max(...comps.map((c) => c.h)), vmax = Math.max(...comps.map((c) => c.v));
  const across = Math.ceil(w / (8 * hmax)), down = Math.ceil(h / (8 * vmax));
  for (const c of comps) { c.stride = across * c.h * 8; c.data = new Uint8ClampedArray(c.stride * down * c.v * 8); }
  const block = new Float64Array(64), tmp = new Float64Array(64);
  for (let mcu = 0; mcu < across * down; mcu++) {
    if (restart && mcu && mcu % restart === 0) {
      while (o < b.length && !(b[o] === 0xff && b[o + 1]! >= 0xd0 && b[o + 1]! <= 0xd7)) o++;
      o += 2; left = 0;
      for (const c of comps) c.pred = 0;
    }
    for (const c of comps) for (let by = 0; by < c.v; by++) for (let bx = 0; bx < c.h; bx++) {
      const q = quant[c.q]!;
      block.fill(0);
      c.pred += extend(decode(c.dc));
      block[0] = c.pred * q[0]!;
      for (let k = 1; k < 64; k++) {
        const s = decode(c.ac), run = s >> 4, size = s & 15;
        if (!size) { if (run !== 15) break; k += 15; continue; }
        k += run;
        if (k > 63) throw new Error("Bad JPEG data");
        block[ZIGZAG[k]!] = extend(size) * q[k]!;
      }
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        let sum = 0;
        for (let u = 0; u < 8; u++) sum += COS[x * 8 + u]! * block[y * 8 + u]!;
        tmp[y * 8 + x] = sum;
      }
      const ox = ((mcu % across) * c.h + bx) * 8, oy = (Math.floor(mcu / across) * c.v + by) * 8;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        let sum = 0;
        for (let v = 0; v < 8; v++) sum += COS[y * 8 + v]! * tmp[v * 8 + x]!;
        c.data[(oy + y) * c.stride + ox + x] = sum / 4 + 128;
      }
    }
  }

  const pixels = new Uint32Array(w * h), out = new Uint8ClampedArray(3);
  const sample = (c: Component, x: number, y: number) => c.data[Math.floor((y * c.v) / vmax) * c.stride + Math.floor((x * c.h) / hmax)]!;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const l = sample(comps[0]!, x, y);
    if (comps.length === 1) out.fill(l);
    else {
      const cb = sample(comps[1]!, x, y) - 128, cr = sample(comps[2]!, x, y) - 128;
      out[0] = l + 1.402 * cr;
      out[1] = l - 0.344136 * cb - 0.714136 * cr;
      out[2] = l + 1.772 * cb;
    }
    pixels[y * w + x] = (0xff000000 | (out[0]! << 16) | (out[1]! << 8) | out[2]!) >>> 0;
  }
  return { pixels, w, h, version: 0 };
}
