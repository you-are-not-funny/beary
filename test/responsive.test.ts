import { expect, test } from "bun:test";
import { Col, Grid, Row, type Size } from "../src/ui/node.ts";
import { mount } from "./helpers.ts";

test("minWidth keeps a growing child visible", () => {
  let hit = 0;
  const m = mount(() => Row({}, Col({ width: 190 }), Col({ grow: 1, minWidth: 40, onClick: () => hit++ })));
  m.click(195, 10);
  expect(hit).toBe(1);
});
test("the view receives the size and updates on resize", () => {
  const seen: number[] = [];
  const m = mount((({ width }: Size) => { seen.push(width); return Col({}); }) as () => ReturnType<typeof Col>);
  m.ui.resize(500, 300);
  m.ui.render();
  expect(seen).toEqual([200, 500]);
});

test.each([[100, 1], [210, 2], [1000, 3]])("Grid at width %p has %p columns", (width, columns) => {
  const g = Grid(width, { minItemWidth: 100, gap: 10 }, "a", "b", "c");
  expect(g.kind === "box" && g.children.length).toBe(Math.ceil(3 / columns));
});
test("maxWidth caps a growing child and can be centered", () => {
  let hit = 0;
  const m = mount(() => Row({ justify: "center" }, Col({ grow: 1, maxWidth: 100, onClick: () => hit++ })));
  m.click(10, 10); m.click(100, 10); m.click(190, 10);
  expect(hit).toBe(1);
});
