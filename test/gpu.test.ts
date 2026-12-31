import { expect, test } from "bun:test";
import { GpuPainter } from "../src/render/gpu.ts";

// A stand-in for SDL that records draw calls.
function fake() {
  const calls: number[] = [];
  const sdl = new Proxy({} as any, {
    get: (_, name) => (...args: any[]) => {
      if (name === "SDL_RenderGeometry") calls.push(args[5]);
      return 1;
    },
  });
  const painter = new GpuPainter(sdl, 1 as any);
  painter.resize(800, 600, 1);
  painter.clear("#000000");
  return { painter, calls };
}

test("many shapes and clip changes stay in one draw call", () => {
  const { painter, calls } = fake();
  for (let i = 0; i < 500; i++) {
    painter.pushClip({ x: 0, y: 0, w: 400, h: 300 });
    painter.fillRect({ x: i % 300, y: i % 200, w: 60, h: 30 }, "#ffffff", 8);
    painter.popClip();
  }
  painter.end();
  expect(calls.length).toBe(1);
});

test("fully clipped shapes cost nothing", () => {
  const { painter } = fake();
  painter.fillRect({ x: 900, y: 0, w: 50, h: 50 }, "#ffffff", 8);
  expect(painter.stats.quads).toBe(0);
});

test("a full atlas draws what is pending and starts again", () => {
  const { painter, calls } = fake();
  for (let i = 0; i < 8; i++) painter.shadow({ x: 10, y: 10, w: 700, h: 500 }, "#000000", 300 + i, 0);
  painter.end();
  expect(calls.length).toBeGreaterThan(1);
  expect(calls.reduce((a, b) => a + b, 0)).toBe(painter.stats.quads * 6);
});
