// Where do Beary's vertices come from? Run: bun bench/breakdown.ts
import { view } from "./scene-view.ts";
import { UiRoot } from "../src/ui/root.ts";
import { Font } from "../src/text/font.ts";
import { GpuPainter } from "../src/render/gpu.ts";

const painter = new GpuPainter(new Proxy({} as any, { get: () => () => 1 }), 1 as any);
const totals: Record<string, { calls: number; vertices: number }> = {};
let depth = 0;
const target = painter as any, proto = Object.getPrototypeOf(painter);
for (const name of Object.getOwnPropertyNames(proto)) {
  const method = Object.getOwnPropertyDescriptor(proto, name)!.value;
  if (name === "constructor" || typeof method !== "function") continue;
  target[name] = (...args: unknown[]) => {
    const before = painter.stats.quads;
    depth++;
    const result = method.apply(painter, args);
    // Only the outermost call that added quads is counted, under its own name.
    if (--depth === 0 && painter.stats.quads > before) {
      const t = (totals[name] ??= { calls: 0, vertices: 0 });
      t.calls++;
      t.vertices += (painter.stats.quads - before) * 4;
    }
    return result;
  };
}
const ui = new UiRoot(view, Font.load(), undefined, "#1e1f22", painter);
ui.resize(1280, 800, 1);
ui.render();
console.log("Where Beary's vertices come from (painter method, calls, vertices):");
for (const [name, t] of Object.entries(totals)) console.log(`  ${name.padEnd(24)}${String(t.calls).padStart(4)} calls ${String(t.vertices).padStart(6)} vertices`);
console.log("Text is 4 vertices per glyph. A rounded box, border or shadow is up to 9 slices (36 vertices).");
