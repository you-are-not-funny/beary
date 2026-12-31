import { existsSync } from "node:fs";
import { join } from "node:path";

/** Finds a native library in dist/ next to the framework, so the working directory does not matter. */
export function nativeLib(base: string, envVar: string): string {
  const file = process.platform === "win32" ? `${base}.dll`
    : process.platform === "darwin" ? `lib${base}.dylib` : `lib${base}.so`;
  const override = process.env[envVar];
  if (override) return override;
  const local = join(import.meta.dir, "..", "..", "dist", file);
  return existsSync(local) ? local : file;
}
