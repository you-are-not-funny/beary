// CPU cost of one Beary frame (build + layout + vertex generation), no GPU submission.
// Run: bun bench/scene.ts     Compare: cargo run --release --manifest-path bench/egui/Cargo.toml
import { setFrame, view } from "./scene-view.ts";
import { UiRoot } from "../src/ui/root.ts";
import { Font } from "../src/text/font.ts";
import { GpuPainter } from "../src/render/gpu.ts";

const noSdl = new Proxy({} as any, { get: () => () => 1 });
const painter = new GpuPainter(noSdl, 1 as any);
const ui = new UiRoot(view, Font.load(), undefined, "#1e1f22", painter);
ui.resize(1280, 800, 1);
const samples: number[] = [];
for (let frame = 0; frame < 700; frame++) {
  setFrame(frame);
  const t = performance.now();
  ui.invalidate();
  ui.render();
  painter.end();
  if (frame >= 200) samples.push(performance.now() - t);
}
samples.sort((a, b) => a - b);
console.log(`beary  median ${samples[250]!.toFixed(2)} ms  p99 ${samples[495]!.toFixed(2)} ms  vertices ${painter.stats.quads * 4}  RSS ${(process.memoryUsage().rss / 1e6).toFixed(0)} MB`);
