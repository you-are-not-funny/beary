import { add, compile, coord, div, packRgb, type Expr, type Program, type Value } from "./expr.ts";
import { Gpu } from "./mgpu.ts";
import type { Image } from "../render/canvas.ts";

/** x, y, w, h are in layout units; t is seconds since the app started. */
export interface ShaderInput { x: Expr; y: Expr; w: number; h: number; t: number }
/** Returns [r, g, b], each 0..1. */
export type ShaderFn = (input: ShaderInput) => [Value, Value, Value];

export function buildShader(fn: ShaderFn, pw: number, ph: number, scale: number, t: number): Program {
  const x = div(add(coord(3), 0.5), scale), y = div(add(coord(2), 0.5), scale);
  return compile(packRgb(...fn({ x, y, w: pw / scale, h: ph / scale, t })));
}

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** One widget's GPU buffer and cached image. Recomputes only when the program or size changes. */
export class ShaderSurface {
  private handle = 0n;
  private w = 0;
  private h = 0;
  private program: Program | null = null;
  private floats = new Float32Array(0);
  private image: Image = { pixels: new Uint32Array(0), w: 0, h: 0, version: 0 };

  render(fn: ShaderFn, w: number, h: number, scale: number, t: number): Image | null {
    const gpu = Gpu.get();
    if (!gpu || w < 1 || h < 1) return null;
    const program = buildShader(fn, w, h, scale, t);
    const resized = w !== this.w || h !== this.h;
    const last = this.program;
    if (!resized && last && same(last.ops, program.ops) && same(last.args, program.args) && same(last.consts, program.consts)) return this.image;
    if (resized) {
      this.dispose();
      this.handle = gpu.alloc(w * h);
      this.w = w; this.h = h;
      this.floats = new Float32Array(w * h);
      this.image = { pixels: new Uint32Array(w * h), w, h, version: 0 };
    }
    gpu.run(this.handle, w, h, program, this.floats);
    const out = this.image.pixels, floats = this.floats;
    for (let i = 0; i < w * h; i++) out[i] = 0xff000000 | floats[i]!;
    this.image.version++;
    this.program = program;
    return this.image;
  }

  dispose() {
    if (this.handle) Gpu.get()?.free(this.handle);
    this.handle = 0n;
    this.w = this.h = 0;
    this.program = null;
  }
}
