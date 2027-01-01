import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { decodeJpeg } from "./jpeg.ts";
import type { Image } from "./canvas.ts";

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Decodes an 8-bit, non-interlaced PNG to straight-alpha ARGB. */
export function decodePng(data: Uint8Array): Image {
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (b.length < 8 || b.readUInt32BE(0) !== 0x89504e47) throw new Error("Not a PNG file");
  let w = 0, h = 0, type = 0, palette: Buffer = Buffer.alloc(0), alpha: Buffer = Buffer.alloc(0);
  const idat: Buffer[] = [];
  for (let o = 8; o + 8 <= b.length; ) {
    const length = b.readUInt32BE(o), name = b.toString("ascii", o + 4, o + 8), body = b.subarray(o + 8, o + 8 + length);
    if (name === "IHDR") {
      w = body.readUInt32BE(0); h = body.readUInt32BE(4); type = body[9]!;
      if (body[8] !== 8 || body[12] !== 0 || !CHANNELS[type]) throw new Error("Unsupported PNG: need 8-bit, non-interlaced");
    } else if (name === "PLTE") palette = body;
    else if (name === "tRNS" && type === 3) alpha = body;
    else if (name === "IDAT") idat.push(body);
    o += length + 12;
  }
  const n = CHANNELS[type]!, stride = w * n, raw = inflateSync(Buffer.concat(idat));
  if (!w || !h || raw.length < h * (stride + 1)) throw new Error("Truncated PNG");
  const px = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x;
      const l = x >= n ? px[i - n]! : 0, u = y ? px[i - stride]! : 0, c = x >= n && y ? px[i - stride - n]! : 0;
      const p = l + u - c, pl = Math.abs(p - l), pu = Math.abs(p - u), pc = Math.abs(p - c);
      const predict = [0, l, u, (l + u) >> 1, pl <= pu && pl <= pc ? l : pu <= pc ? u : c][filter];
      if (predict === undefined) throw new Error("Bad PNG filter");
      px[i] = raw[y * (stride + 1) + 1 + x]! + predict;
    }
  }
  const pixels = new Uint32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * n;
    let r = px[o]!, g = r, bl = r, a = 255;
    if (type === 2 || type === 6) { g = px[o + 1]!; bl = px[o + 2]!; }
    if (type === 6) a = px[o + 3]!;
    if (type === 4) a = px[o + 1]!;
    if (type === 3) { a = alpha[r] ?? 255; const k = r * 3; r = palette[k]!; g = palette[k + 1]!; bl = palette[k + 2]!; }
    pixels[i] = ((a << 24) | (r << 16) | (g << 8) | bl) >>> 0;
  }
  return { pixels, w, h, version: 0 };
}

/** Load once and reuse the result: textures are cached per Image object. */
export function loadImage(path: string): Image {
  const data = readFileSync(path);
  return data[0] === 0xff && data[1] === 0xd8 ? decodeJpeg(data) : decodePng(data);
}
