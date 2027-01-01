import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/** Finds a native library: in dist/ next to the framework, or, for a compiled app, beside the executable or in dist/ there. */
export function nativeLib(base: string, envVar: string): string {
  const file = process.platform === "win32" ? `${base}.dll`
    : process.platform === "darwin" ? `lib${base}.dylib` : `lib${base}.so`;
  const override = process.env[envVar];
  if (override) return override;
  const exe = dirname(process.execPath);
  const places = [join(import.meta.dir, "..", "..", "dist"), exe, join(exe, "dist")];
  return places.map((dir) => join(dir, file)).find((path) => existsSync(path)) ?? file;
}
