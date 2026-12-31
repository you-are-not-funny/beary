import { describe, expect, test } from "bun:test";
import { Button, Checkbox, Col, Row, Text, TextInput, ScrollView, VirtualList, Custom, Spacer, Progress, Shader } from "../src/ui/node.ts";
import { Scan } from "../src/platform/events.ts";
import { mount } from "./helpers.ts";

function input(start: string, extra: { multiline?: boolean } = {}) {
  const s = { value: start, sent: "", clip: "" };
  const m = mount(
    () => TextInput({ value: s.value, onChange: (v) => (s.value = v), onSubmit: (v) => (s.sent = v), autoFocus: true, ...extra }),
    { readClipboard: () => s.clip, writeClipboard: (t) => (s.clip = t) });
  return { s, ...m };
}

describe("text editing", () => {
  const cases: [string, string, [number, number?, boolean?, boolean?][], string][] = [
    ["append", "ab", [], "abX"],
    ["left", "ab", [[Scan.Left]], "aXb"],
    ["home", "ab", [[Scan.Home]], "Xab"],
    ["home then end", "ab", [[Scan.Home], [Scan.End]], "abX"],
    ["right stops at end", "ab", [[Scan.Right]], "abX"],
    ["left stops at start", "a", [[Scan.Left], [Scan.Left]], "Xa"],
    ["backspace", "abc", [[Scan.Backspace]], "abX"],
    ["delete", "abc", [[Scan.Home], [Scan.Delete]], "Xbc"],
    ["ctrl+backspace", "one two", [[Scan.Backspace, 0, true]], "one X"],
    ["ctrl+left", "one two", [[Scan.Left, 0, true]], "one Xtwo"],
    ["ctrl+right", "one two", [[Scan.Home], [Scan.Right, 0, true]], "oneX two"],
    ["shift selects", "abc", [[Scan.Left, 0, false, true]], "abX"],
    ["select all", "abc", [[0, 97, true]], "X"],
    ["emoji is one step", "a\u{1F600}", [[Scan.Backspace]], "aX"],
    ["left collapses selection", "abc", [[0, 97, true], [Scan.Left]], "Xabc"],
    ["right collapses selection", "abc", [[0, 97, true], [Scan.Right]], "abcX"],
  ];
  test.each(cases)("%s", (_, start, keys, expected) => {
    const m = input(start);
    for (const k of keys) m.key(...k);
    m.type("X");
    expect(m.s.value).toBe(expected);
  });
  test("copy, cut and paste", () => {
    const m = input("hey");
    m.key(0, 97, true); m.key(0, 99, true);
    expect(m.s.clip).toBe("hey");
    m.key(0, 120, true);
    expect(m.s.value).toBe("");
    m.key(0, 118, true); m.key(0, 118, true);
    expect(m.s.value).toBe("heyhey");
  });
  test("single line flattens newlines, multiline keeps them", () => {
    const a = input(""); a.type("a\r\nb");
    expect(a.s.value).toBe("a b");
    const b = input("", { multiline: true }); b.type("a\r\nb");
    expect(b.s.value).toBe("a\nb");
  });
  test("enter submits and escape unfocuses", () => {
    const m = input("go");
    m.key(Scan.Return);
    expect(m.s.sent).toBe("go");
    m.key(Scan.Escape); m.type("X");
    expect(m.s.value).toBe("go");
  });
  test("double click selects all", () => {
    const m = input("word");
    m.click(20, 20, 2); m.type("X");
    expect(m.s.value).toBe("X");
  });
});

describe("controls", () => {
  test("button click, Tab, Enter and Space", () => {
    let n = 0;
    const m = mount(() => Col({ align: "start" }, Button("go", () => n++)));
    m.click(10, 10);
    m.key(Scan.Tab); m.key(Scan.Return); m.key(Scan.Space);
    expect(n).toBe(3);
  });
  test("releasing outside does not click", () => {
    let n = 0;
    const m = mount(() => Col({ align: "start" }, Button("go", () => n++)));
    m.ui.handle({ type: "down", x: 10, y: 10, button: 1, clicks: 1 });
    m.ui.handle({ type: "up", x: 190, y: 90, button: 1, clicks: 1 });
    expect(n).toBe(0);
  });
  test("checkbox toggles", () => {
    let on = false;
    const m = mount(() => Checkbox("x", on, (v) => (on = v)));
    m.click(10, 10);
    expect(on).toBe(true);
    m.click(10, 10);
    expect(on).toBe(false);
  });
  test.each([[-1, 0], [0, 0], [0.5, 100], [1, 200], [7, 200], [NaN, 0]])("progress %p fills %p px", (value, width) => {
    const m = mount(() => Col({}, Progress(value, { radius: 0 })));
    let filled = 0;
    for (let x = 0; x < 200; x++) if (m.at(x, 4) === 0xff5865f2) filled++;
    expect(Math.abs(filled - width)).toBeLessThanOrEqual(5);
  });
  test("wheel scrolls a view and hides rows", () => {
    let hit = -1;
    const m = mount(() => ScrollView({ height: 100 }, Array.from({ length: 20 }, (_, i) => Row({ height: 25, onClick: () => (hit = i) }))));
    m.click(5, 5);
    expect(hit).toBe(0);
    m.ui.handle({ type: "wheel", x: 5, y: 5, dx: 0, dy: -100 });
    m.click(5, 5);
    expect(hit).toBeGreaterThan(10);
  });
  test("virtual list builds only visible rows", () => {
    const built = new Set<number>();
    mount(() => VirtualList({ count: 1e6, itemHeight: 20, height: 100, render: (i) => { built.add(i); return Text(`${i}`); } }));
    expect(built.size).toBe(5);
  });
  test("custom widget paints and gets local events", () => {
    let painted = 0, x = -1;
    const m = mount(() => Col({ padding: 10 }, Custom({ height: 40, paint: () => painted++, onEvent: (e) => { if (e.type === "down") x = e.x; } })));
    m.click(30, 20);
    expect(painted).toBeGreaterThan(0);
    expect(x).toBe(20);
  });
  test("spacer pushes to the end", () => {
    let n = 0;
    const m = mount(() => Row({ height: 30 }, Spacer(), Col({ width: 30, onClick: () => n++ })));
    m.click(185, 10); m.click(10, 10);
    expect(n).toBe(1);
  });
  test("shader without a GPU still renders", () => {
    expect(() => mount(() => Shader({ height: 20, shader: () => [1, 0, 0] }))).not.toThrow();
  });
});
