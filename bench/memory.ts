// Where does memory go? Run: bun bench/memory.ts
// Takes about 20 seconds; leave the window alone.
// Each line is the whole process's memory (RSS) after that stage.
const mb = (n: number) => (n / 1e6).toFixed(0).padStart(4) + " MB";
let last = 0;
const step = (name: string) => {
  const now = process.memoryUsage().rss;
  console.log(`${name.padEnd(34)}${mb(now)}   (${last ? (now >= last ? "+" : "-") + mb(Math.abs(now - last)).trim() : "start"})`);
  last = now;
};
step("Bun alone");
const { App, Gpu } = await import("../src/index.ts");
const { createChat } = await import("../examples/chat.ts");
step("Beary code loaded");
const app = new App({ title: "Beary memory", width: 1024, height: 640 });
const running = app.run(createChat());
await Bun.sleep(1000);
step("window, renderer, font, 1st frame");
// Normal on-screen frames. No capture(): copying pixels back allocates memory that real apps do not.
for (let i = 0; i < 600; i++) { app.invalidate(); await Bun.sleep(16); }
step("after 600 redraw requests");
Bun.gc(true);
await Bun.sleep(200);
step("after garbage collection");
console.log(`${"  of which live JavaScript objects".padEnd(34)}${mb((await import("bun:jsc")).heapStats().heapSize)}`);
Gpu.get();
step("mgpu loaded (only if you use Shader)");
app.quit();
await running;
process.exit(0);
