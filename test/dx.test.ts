import { expect, test } from "bun:test";
import { Col, Button, Progress, memo, state, gx } from "../src/index.ts";
import { listeners } from "../src/ui/state.ts";

test("children: strings, numbers, arrays and false", () => {
  const n = Col({}, "a", 0, [["b"], false], null, Button("c", () => {}));
  expect(n.kind === "box" && n.children.length).toBe(4);
});
test("state redraws only on change", () => {
  let hits = 0;
  const f = () => hits++;
  listeners.add(f);
  const s = state({ n: 0 });
  s.n = 0; s.n = 1;
  listeners.delete(f);
  expect(hits).toBe(1);
});
test("memo and chaining", () => {
  const a = memo("k", [1], () => Progress(0.5));
  expect(memo("k", [1], () => Progress(0.5))).toBe(a);
  expect(memo("k", [2], () => Progress(0.5))).not.toBe(a);
  expect(gx.compile(gx.coord(3).div(10).sin()).ops).toEqual(gx.compile(gx.sin(gx.div(gx.coord(3), 10))).ops);
});
