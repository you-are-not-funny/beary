// Run on your own machine: bun run bench
import { App, Col, Row, Text, VirtualList } from "../src/index.ts";

const view = () =>
  Col({ padding: 12, gap: 10 },
    Row({ gap: 8, height: 90 }, ...Array.from({ length: 10 }, (_, i) =>
      Col({ grow: 1, radius: 14, padding: 10, bg: { from: "#5865f2", to: "#2b2d31" }, shadow: { color: "#00000080", blur: 10, y: 4 }, border: { color: "#ffffff30" } },
        Text(`Card ${i + 1}`, { size: 15 })))),
    VirtualList({
      id: "rows", grow: 1, count: 100_000, itemHeight: 24,
      render: (i) => Row({ padding: [0, 8], gap: 12, align: "center", radius: 6, bg: i % 2 ? "#2b2d31" : "#313338" },
        Text(`#${i}`, { width: 70, color: "#949ba4" }), Text("The quick brown fox jumps over the lazy dog. 0123456789")),
    }));

for (const renderer of ["gpu", "software"] as const) {
  const app = new App({ title: `Beary bench (${renderer})`, width: 1280, height: 800, renderer, vsync: false });
  const running = app.run(view);
  await Bun.sleep(500);
  const n = 200, t0 = performance.now();
  for (let i = 0; i < n; i++) {
    app.invalidate();
    app.capture(); // includes a GPU readback, so the work has really finished
  }
  const synced = (performance.now() - t0) / n;
  app.invalidate();
  await Bun.sleep(100);
  const { renderer: name, drawCalls, quads, frameMs } = app.info;
  console.log(`${renderer}: ${name} | ${drawCalls} draw calls, ${quads} quads | submit ${frameMs.toFixed(2)} ms | with readback ${synced.toFixed(2)} ms`);
  app.quit();
  await running;
}
