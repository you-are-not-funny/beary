import { dlopen, FFIType as T, ptr, CString, type Pointer } from "bun:ffi";
import { nativeLib } from "../platform/paths.ts";
import type { Program } from "./expr.ts";

function load() {
  // Allow integrated GPUs and CPU OpenCL devices, as the Python wrapper does.
  process.env.MIRAI_GPU ??= "any";
  return dlopen(nativeLib("mgpu", "MGPU_LIB_PATH"), {
    mi_MgpuInit: { args: [], returns: T.i32 },
    mi_MgpuFinish: { args: [], returns: T.void },
    mi_MgpuDeviceName: { args: [], returns: T.ptr },
    mi_MgpuAlloc: { args: [T.i64, T.i32], returns: T.i64 },
    mi_MgpuFree: { args: [T.i64], returns: T.i32 },
    mi_MgpuRead: { args: [T.i64, T.ptr], returns: T.i32 },
    mi_MgpuIterate: {
      args: [T.ptr, T.i32, T.ptr, T.i32, T.ptr, T.ptr, T.ptr, T.i32, T.ptr, T.i32,
             T.ptr, T.i32, T.ptr, T.i32, T.i32, T.f64, T.i32],
      returns: T.i32,
    },
  }).symbols;
}

const check = (code: number | bigint, what: string) => {
  if (code < 0) throw new Error(`mgpu ${what} failed (${code})`);
};

export class Gpu {
  private constructor(private lib: ReturnType<typeof load>, readonly device: string) {}

  private static instance: Gpu | null | undefined;

  /** The shared device, or null when mgpu or an OpenCL device is unavailable. */
  static get(): Gpu | null {
    if (Gpu.instance !== undefined) return Gpu.instance;
    try {
      const lib = load();
      if (!lib.mi_MgpuInit()) throw new Error("no OpenCL device");
      const name = lib.mi_MgpuDeviceName();
      Gpu.instance = new Gpu(lib, name ? String(new CString(name as Pointer)) : "unknown");
    } catch (e) {
      console.warn(`Beary: GPU shaders disabled: ${(e as Error).message}`);
      Gpu.instance = null;
    }
    return Gpu.instance;
  }

  alloc(n: number): bigint {
    const h = this.lib.mi_MgpuAlloc(BigInt(n), 4);
    check(h, "alloc");
    return BigInt(h);
  }

  free(handle: bigint) { this.lib.mi_MgpuFree(handle); }

  /** Evaluates a program once per element of a w*h float32 buffer and reads it back. */
  // Reused by every run(), so a shader frame allocates no argument arrays.
  private states = new BigInt64Array(1);
  private lens = new Int32Array(1);
  private offsets = new Int32Array(5);
  private dims = new BigInt64Array([1n, 1n, 1n, 1n]);
  private noConsts = new Float64Array(1);

  run(handle: bigint, w: number, h: number, p: Program, out: Float32Array) {
    const { states, lens, offsets, dims } = this;
    states[0] = handle;
    lens[0] = p.ops.length;
    dims[2] = BigInt(h);
    dims[3] = BigInt(w);
    const consts = p.consts.length ? p.consts : this.noConsts;
    check(this.lib.mi_MgpuIterate(ptr(states), 1, null, 0, ptr(p.ops), ptr(p.args), ptr(lens), 1,
      ptr(consts), p.consts.length, ptr(offsets), 0, ptr(dims), 0, 1, -1, 1), "iterate");
    check(this.lib.mi_MgpuRead(handle, ptr(out)), "read");
  }

  finish() {
    this.lib.mi_MgpuFinish();
    Gpu.instance = undefined;
  }
}
