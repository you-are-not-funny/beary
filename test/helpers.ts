import { UiRoot, type Clipboard } from "../src/ui/root.ts";
import { Font } from "../src/text/font.ts";
import { Canvas } from "../src/render/canvas.ts";
import type { Node } from "../src/ui/node.ts";

export const font = Font.load();
export function mount(view: () => Node, clip?: Clipboard) {
  const canvas = new Canvas(1, 1);
  const ui = new UiRoot(view, font, clip, "#000000", canvas);
  ui.resize(200, 100);
  ui.render();
  const click = (x: number, y: number, clicks = 1) => {
    for (const type of ["down", "up"] as const) ui.handle({ type, x, y, button: 1, clicks });
    ui.render();
  };
  const key = (scancode: number, code = 0, ctrl = false, shift = false) => {
    ui.handle({ type: "key", scancode, key: code, ctrl, shift });
    ui.render();
  };
  const type = (text: string) => { ui.handle({ type: "text", text }); ui.render(); };
  const at = (x: number, y: number) => canvas.pixels[y * canvas.width + x]! >>> 0;
  return { ui, canvas, click, key, type, at };
}
