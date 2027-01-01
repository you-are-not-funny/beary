import { afterEach, expect, test } from "bun:test";
import { Col } from "../src/ui/node.ts";
import { closeMenu, current, openMenu } from "../src/ui/menu.ts";
import { Scan } from "../src/platform/events.ts";
import { mount } from "./helpers.ts";

afterEach(closeMenu);

function setup() {
  const hits = { picked: 0, below: 0 };
  const m = mount(() => Col({ height: 100, onClick: () => hits.below++, onContextMenu: () => openMenu([{ label: "Copy", action: () => hits.picked++ }]) }));
  const right = (x: number, y: number) => { m.ui.handle({ type: "down", x, y, button: 3, clicks: 1 }); m.ui.render(); };
  return { hits, right, ...m };
}

test("right click opens a menu and choosing closes it", () => {
  const m = setup();
  m.right(10, 10);
  m.click(30, 25);
  expect(m.hits).toEqual({ picked: 1, below: 0 });
  expect(current).toBeNull();
});
test("a click outside only closes the menu", () => {
  const m = setup();
  m.right(10, 10);
  m.click(190, 90);
  expect(m.hits).toEqual({ picked: 0, below: 0 });
  expect(current).toBeNull();
});
test("Escape closes, and a menu near the edge stays on screen", () => {
  const m = setup();
  m.right(199, 99);
  m.click(180, 80);
  expect(m.hits.picked).toBe(1);
  openMenu([{ label: "x", action: () => {} }]);
  m.key(Scan.Escape);
  expect(current).toBeNull();
});
