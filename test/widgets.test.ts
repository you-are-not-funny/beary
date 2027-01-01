import { afterEach, expect, test } from "bun:test";
import { Col, Radio, Slider } from "../src/ui/node.ts";
import { closeMenu, current, openMenu } from "../src/ui/menu.ts";
import { Scan } from "../src/platform/events.ts";
import { mount } from "./helpers.ts";

afterEach(closeMenu);

test("slider follows press, drag and arrow keys", () => {
  let v = 0;
  const m = mount(() => Col({}, Slider(v, (n) => (v = n))));
  m.click(100, 8);
  expect(v).toBe(0.5);
  m.ui.handle({ type: "down", x: 20, y: 8, button: 1, clicks: 1 });
  m.ui.handle({ type: "move", x: 500, y: 90 });
  m.ui.handle({ type: "up", x: 500, y: 90, button: 1, clicks: 1 });
  expect(v).toBe(1);
  m.key(Scan.Tab); m.key(Scan.Left);
  expect(v).toBe(0.95);
});
test("radio selects", () => {
  let n = 0;
  const m = mount(() => Col({}, Radio("a", false, () => n++)));
  m.click(10, 10);
  expect(n).toBe(1);
});
test("tooltip appears on hover and goes away", () => {
  const m = mount(() => Col({ height: 40, tooltip: "Hello" }));
  const snapshot = () => { m.ui.render(); return m.canvas.pixels.join(); };
  const plain = snapshot();
  m.ui.handle({ type: "move", x: 10, y: 10 });
  expect(snapshot()).not.toBe(plain);
  m.ui.handle({ type: "leave" });
  expect(snapshot()).toBe(plain);
});
test("menu keyboard: arrows, submenu, back and choose", () => {
  let picked = "";
  const m = mount(() => Col({}));
  openMenu([{ label: "a", action: () => (picked = "a") }, { label: "more", submenu: [{ label: "b", action: () => (picked = "b") }] }]);
  m.key(Scan.Up); m.key(Scan.Right);
  expect(current?.items[0]?.label).toBe("b");
  m.key(Scan.Left);
  expect(current?.items.length).toBe(2);
  m.key(Scan.Down); m.key(Scan.Down); m.key(Scan.Return); m.key(Scan.Down); m.key(Scan.Return);
  expect(picked).toBe("b");
  expect(current).toBeNull();
});
