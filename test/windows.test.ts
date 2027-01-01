import { expect, test } from "bun:test";
import { eventTargets } from "../src/platform/events.ts";
import { Button, Col, Slider, TextInput } from "../src/ui/node.ts";
import { closeMenu, openMenu } from "../src/ui/menu.ts";
import { mount } from "./helpers.ts";

test("events reach the right window", () => {
  expect(eventTargets(0x401, 2, [1, 2])).toEqual([2]);
  expect(eventTargets(0x401, 9, [1, 2])).toEqual([]);
  expect(eventTargets(0x100, 2, [1, 2])).toEqual([1, 2]);
});
test("a menu opens only in the window that asked for it", () => {
  const view = () => Col({ align: "start" }, Button("m", () => openMenu([{ label: "x" }])));
  const a = mount(view), b = mount(view);
  a.click(10, 10);
  expect(a.ui.accessibilityTree().children.length).toBe(2);
  b.ui.invalidate();
  expect(b.ui.accessibilityTree().children.length).toBe(1);
  closeMenu();
});
test("accessibility tree has roles, names and values", () => {
  const m = mount(() => Col({}, Button("Save", () => {}), TextInput({ value: "hi", placeholder: "Name", onChange: () => {} }), Slider(0.5, () => {}, { label: "Volume" })));
  expect(m.ui.accessibilityTree().children.map((c) => [c.role, c.name, c.value])).toEqual([
    ["button", "Save", undefined], ["textbox", "Name", "hi"], ["slider", "Volume", undefined]]);
});
