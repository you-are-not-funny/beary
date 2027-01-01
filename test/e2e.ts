// End to end on real SDL3 + mgpu: bun test/e2e.ts [screenshot-dir]
import { App, Col, Gpu, Row, ScrollView, Shader, Text, gx } from "../src/index.ts";
import { createChat } from "../examples/chat.ts";
import { view as shaderView, waves, glow } from "../examples/shaders.ts";
import { buildShader, ShaderSurface } from "../src/gpu/shader.ts";
import type { Program } from "../src/gpu/expr.ts";

const dir = process.argv[2] ?? ".";
let failed = false;
const check = (name: string, ok: boolean) => { console.log(ok ? "ok  " : "FAIL", name); failed ||= !ok; };

// Reference evaluator for the postfix VM, in float32.
function evaluate(p: Program, col: number, row: number): number {
  const s: number[] = [];
  const two: Record<number, (a: number, b: number) => number> = {
    3: (a, b) => a + b, 4: (a, b) => a - b, 5: (a, b) => a * b, 6: (a, b) => a / b, 12: (a, b) => a ** b,
    16: Math.min, 17: Math.max,
  };
  const one: Record<number, (a: number) => number> = { 7: Math.sin, 10: Math.sqrt, 11: Math.abs, 18: (a) => -a, 19: Math.floor };
  p.ops.forEach((op, i) => {
    if (op === 2) s.push(Math.fround(p.consts[p.args[i]!]!));
    else if (op === 23) s.push(p.args[i] === 3 ? col : row);
    else if (two[op]) { const b = s.pop()!; s.push(Math.fround(two[op]!(s.pop()!, b))); }
    else if (one[op]) s.push(Math.fround(one[op]!(s.pop()!)));
    else throw new Error(`evaluator: op ${op}`);
  });
  return s[0]!;
}

const gpu = Gpu.get();
check(`mgpu device: ${gpu?.device}`, !!gpu);
for (const [name, fn] of Object.entries({ waves, glow })) {
  const surface = new ShaderSurface(), w = 97, h = 53;
  const image = surface.render(fn, w, h, 1.5, 0.7)!;
  const program = buildShader(fn, w, h, 1.5, 0.7);
  let worst = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const got = image.pixels[y * w + x]!, want = evaluate(program, x, y);
    for (const s of [0, 8, 16]) worst = Math.max(worst, Math.abs(((got >>> s) & 255) - ((want >>> s) & 255)));
  }
  check(`${name}: ${program.ops.length} ops match reference (max channel error ${worst})`, worst <= 1);
  check(`${name}: unchanged program is served from cache`, surface.render(fn, w, h, 1.5, 0.7) === image);
  surface.dispose();
}

// A raw SDL3 event, laid out as in SDL_events.h.
function raw(type: number, fill: (v: DataView) => void = () => {}) {
  const b = new Uint8Array(128), v = new DataView(b.buffer);
  v.setUint32(0, type, true);
  fill(v);
  return b;
}
const mouse = (type: number, x: number, y: number) => raw(type, (v) => {
  v.setUint8(24, 1); v.setUint8(26, 1);
  v.setFloat32(28, x, true); v.setFloat32(32, y, true);
});

// The GPU path must match the software rasterizer, which serves as the reference.
const driver = process.env.BEARY_DRIVER;
const scene = () => Col({ padding: 16, gap: 12 },
  Row({ gap: 24, height: 100 },
    Col({ width: 160, radius: 18, padding: 10, bg: { from: "#5865f2", to: "#101014" }, shadow: { color: "#000000c0", blur: 12, y: 5 } }, Text("Gradient + shadow")),
    Col({ width: 160, radius: 10, bg: "#404249", border: { color: "#ffffff", width: 3 } }),
    Col({ width: 100, height: 40, radius: 20, bg: "#23a55a" }),
    Col({ width: 7, height: 5, radius: 3, bg: "#ffffff" }),
    Col({ width: 90, bg: "#ff000080", border: { color: "#00ff00" } })),
  ScrollView({ height: 70, bg: "#2b2d31" }, ...Array.from({ length: 9 }, (_, i) => Text(`Clipped row ${i} AVWaje é Ω Ж`, { size: 17 }))),
  Shader({ height: 90, radius: 16, shader: waves }));
const shoot = async (renderer: "gpu" | "software") => {
  const a = new App({ width: 640, height: 360, renderer, driver });
  const done = a.run(scene);
  await Bun.sleep(400);
  const shot = a.capture()!, info = a.info;
  a.screenshot(`${dir}/scene-${renderer}.png`);
  a.quit();
  await done;
  return { ...shot, info };
};
const soft = await shoot("software"), hard = await shoot("gpu");
let differing = 0, worstDiff = 0, sum = 0;
for (let i = 0; i < soft.pixels.length; i++) {
  let d = 0;
  for (const s of [0, 8, 16]) d = Math.max(d, Math.abs(((soft.pixels[i]! >>> s) & 255) - ((hard.pixels[i]! >>> s) & 255)));
  if (d > 3) differing++;
  sum += d;
  worstDiff = Math.max(worstDiff, d);
}
const share = differing / soft.pixels.length;
check(`GPU (${hard.info.renderer}, ${hard.info.drawCalls} draw calls, ${hard.info.quads} quads) matches software: ${(share * 100).toFixed(3)}% of pixels differ by >3, mean ${(sum / soft.pixels.length).toFixed(3)}, max ${worstDiff}`,
  hard.w === soft.w && share < 0.005);

const app = new App({ title: "Beary e2e", driver });
const view = createChat();
let clickedTitle = "";
const running = app.run(() => {
  const tree = view();
  clickedTitle = JSON.stringify(tree).match(/"text":"#  ([a-z-]+)","style":\{"size":16/)?.[1] ?? "";
  return tree;
});
await Bun.sleep(300);
const win = app.nativeWindow!;
app.screenshot(`${dir}/chat.png`);
check(`window ${win.pixelWidth}x${win.pixelHeight}`, win.pixelWidth === 1024);
// Third channel row: y = 12 + 2 * (34 + 4) + 17.
win.push(mouse(0x401, 150, 105));
win.push(mouse(0x402, 150, 105));
await Bun.sleep(200);
check(`click switched channel to ${clickedTitle}`, clickedTitle === "gpu-dev");
app.screenshot(`${dir}/clicked.png`);
// An expose event must draw at once, without waiting for the main loop (this is what resizing relies on).
let draws = 0;
win.onExpose(() => draws++);
win.push(raw(0x204));
check("expose event draws immediately", draws === 1);
// Closing a second window must leave the first one running.
const other = new App({ title: "second", width: 400, height: 300, driver });
const otherRunning = other.run(() => ({ kind: "box", dir: "column", style: {}, children: [] }));
await Bun.sleep(300);
win.push(raw(0x210, (v) => v.setUint32(16, other.nativeWindow!.id, true)));
await Promise.race([otherRunning, Bun.sleep(1000)]);
check("closing a second window keeps the first", other.nativeWindow !== null && app.capture() !== null);
other.quit();
await otherRunning;
app.quit();
await running;

const second = new App({ title: "Beary shaders", width: 800, height: 360, driver });
const shaders = second.run(shaderView);
await Bun.sleep(3000);
second.screenshot(`${dir}/shaders.png`);
second.nativeWindow!.push(raw(0x100));
await shaders;
check("SDL quit event ends the loop", true);
gpu?.finish();
process.exit(failed ? 1 : 0);
