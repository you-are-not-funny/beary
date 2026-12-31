// Layout cost for nested UIs (cards in rows in columns, several levels down).
import { Col, Row, Text, type Node } from "../src/ui/node.ts";
import { UiRoot } from "../src/ui/root.ts";
import { Font } from "../src/text/font.ts";
import { Canvas } from "../src/render/canvas.ts";

const nest = (depth: number): Node => (depth === 0 ? Text("leaf") : (depth % 2 ? Row : Col)({ padding: 1 }, nest(depth - 1), Text(`level ${depth}`)));
const font = Font.load();
for (const depth of [4, 8, 16]) {
  const nothing = new Proxy({} as any, { get: (_, k) => (k === "width" || k === "height" ? 800 : () => 0) }) as Canvas;
  const ui = new UiRoot(() => Col({}, Array.from({ length: 20 }, () => nest(depth))), font, undefined, "#000000", nothing);
  ui.resize(1280, 800);
  const samples = Array.from({ length: 120 }, () => { const t = performance.now(); ui.invalidate(); ui.render(); return performance.now() - t; }).slice(40).sort((a, b) => a - b);
  console.log(`depth ${String(depth).padStart(2)}: median ${samples[40]!.toFixed(2)} ms`);
}
