import { describe, expect, test } from "bun:test";
import { Button, Col, ScrollView, Text, TextInput } from "../src/ui/node.ts";
import { UiRoot } from "../src/ui/root.ts";
import { Font } from "../src/text/font.ts";
import { Canvas } from "../src/render/canvas.ts";
import { Scan, decodeEvent } from "../src/platform/events.ts";
import * as gx from "../src/gpu/expr.ts";

const font = Font.load();
const key = (scancode: number, k = 0, ctrl = false, shift = false) => ({ type: "key" as const, scancode, key: k, ctrl, shift });
const click = (ui: UiRoot, x: number, y: number) => {
  ui.handle({ type: "down", x, y, button: 1, clicks: 1 });
  ui.handle({ type: "up", x, y, button: 1, clicks: 1 });
};
const make = (view: ConstructorParameters<typeof UiRoot>[0], clip?: ConstructorParameters<typeof UiRoot>[2]) => {
  const ui = new UiRoot(view, font, clip);
  ui.resize(300, 200);
  return ui;
};

describe("canvas", () => {
  test("square fill is fully opaque inside (old shader drew it at half strength)", () => {
    const c = new Canvas(40, 40);
    c.fillRect({ x: 0, y: 0, w: 40, h: 40 }, "#1e1f22");
    expect(c.pixels.every((p) => p === 0xff1e1f22)).toBe(true);
  });
  test("rounded corners, clip and off-screen rects", () => {
    const c = new Canvas(40, 40);
    c.fillRect({ x: 0, y: 0, w: 40, h: 40 }, "#ffffff", 12);
    expect(c.pixels[0]).toBe(0);
    expect(c.pixels[20 * 40 + 20]).toBe(0xffffffff);
    c.pushClip({ x: 0, y: 0, w: 5, h: 5 });
    c.fillRect({ x: -100, y: -100, w: 500, h: 500 }, "#ff0000");
    c.popClip();
    expect(c.pixels[2 * 40 + 2]).toBe(0xffff0000);
    expect(c.pixels[20 * 40 + 20]).toBe(0xffffffff);
    c.shadow({ x: 30, y: 30, w: 50, h: 50 }, "#00000080", 8, 4);
  });
});

describe("events", () => {
  test("uses SDL3 offsets", () => {
    const v = new DataView(new ArrayBuffer(128));
    v.setUint32(0, 0x400, true);
    v.setFloat32(28, 12, true);
    v.setFloat32(32, 34, true);
    expect(decodeEvent(v, () => "")).toEqual({ type: "move", x: 12, y: 34 });
  });
});

describe("ui", () => {
  test("click fires on release over the same target, Tab and Enter work", () => {
    let n = 0;
    const ui = make(() => Col({ align: "start" }, Button("Go", { width: 100, height: 40, onClick: () => n++ })));
    click(ui, 10, 10);
    ui.handle({ type: "down", x: 10, y: 10, button: 1, clicks: 1 });
    ui.handle({ type: "up", x: 250, y: 150, button: 1, clicks: 1 });
    expect(n).toBe(1);
    ui.handle(key(Scan.Tab));
    ui.handle(key(Scan.Return));
    expect(n).toBe(2);
  });
  test("text editing, clipboard and submit", () => {
    let value = "", sent = "", board = "";
    const ui = make(() => Col({}, TextInput({ value, autoFocus: true, onChange: (v) => (value = v), onSubmit: (v) => { sent = v; value = ""; } })),
      { readClipboard: () => board, writeClipboard: (t) => (board = t) });
    ui.render();
    for (const ch of "helo") ui.handle({ type: "text", text: ch });
    ui.handle(key(Scan.Left));
    ui.handle({ type: "text", text: "l" });
    expect(value).toBe("hello");
    ui.handle(key(4, 97, true));
    ui.handle(key(27, 120, true));
    expect([value, board]).toEqual(["", "hello"]);
    ui.handle(key(25, 118, true));
    ui.handle({ type: "text", text: "😀" });
    ui.handle(key(Scan.Backspace));
    ui.handle(key(Scan.Return));
    expect([sent, value]).toEqual(["hello", ""]);
    ui.handle({ type: "text", text: "a" });
    expect(value).toBe("a");
  });
  test("scroll sticks to bottom, wheel scrolls, clipped items are not clickable", () => {
    const clicked: number[] = [];
    let count = 20;
    const ui = make(() => ScrollView({ stickToBottom: true },
      ...Array.from({ length: count }, (_, i) => Col({ height: 40, onClick: () => clicked.push(i) }, Text(`${i}`)))));
    click(ui, 10, 190);
    ui.handle({ type: "wheel", x: 10, y: 10, dx: 0, dy: 100 });
    click(ui, 10, 10);
    ui.handle({ type: "wheel", x: 10, y: 10, dx: 0, dy: -100 });
    count = 30;
    ui.invalidate();
    click(ui, 10, 190);
    expect(clicked).toEqual([19, 0, 29]);
  });
});

describe("multiline, IME and fonts", () => {
  test("Shift+Enter adds a line, Up/Home move within lines, Enter submits", () => {
    let value = "", sent = "";
    const ui = make(() => Col({}, TextInput({ value, autoFocus: true, multiline: true, onChange: (v) => (value = v), onSubmit: (v) => (sent = v) })));
    ui.render();
    ui.handle({ type: "text", text: "ab" });
    ui.handle(key(Scan.Return, 0, false, true));
    ui.handle({ type: "text", text: "cd" });
    ui.handle(key(Scan.Up));
    ui.handle(key(Scan.Home));
    ui.handle({ type: "text", text: ">" });
    expect(value).toBe(">ab\ncd");
    ui.handle({ type: "compose", text: "にほ" });
    ui.handle(key(Scan.Return));
    expect([sent, value]).toEqual(["", ">ab\ncd"]);
    ui.handle({ type: "text", text: "日本" });
    ui.handle(key(Scan.Return));
    expect(sent).toBe(">日本ab\ncd");
    ui.render();
  });
  test("line ranges cover long text without losing characters", () => {
    const text = "one two three " + "x".repeat(80) + "\n\nend";
    const lines = font.lineRanges(text, 14, 100);
    expect(lines.map(([a, b]) => text.slice(a, b)).join("")).toBe(text.replaceAll("\n", ""));
    expect(lines.every(([a, b]) => font.measure(text.slice(a, b).trimEnd(), 14) <= 101)).toBe(true);
  });
  test("characters missing from the main font come from a fallback", () => {
    expect(font.measure("漢", 20)).toBeGreaterThan(15);
  });
});

describe("expr", () => {
  test("tracks stack depth and rejects programs over 16 slots", () => {
    let right: gx.Expr = gx.lit(1);
    for (let i = 0; i < 20; i++) right = gx.add(gx.coord(3), right);
    expect(right.depth).toBe(2);
    let bad: gx.Expr = gx.lit(1);
    for (let i = 0; i < 20; i++) bad = gx.sub(gx.coord(3), bad);
    expect(() => gx.compile(bad)).toThrow("16");
    const p = gx.compile(gx.sdRoundRect(gx.coord(3), gx.coord(2), 1, 1, 1, 1, 0.5));
    expect(p.ops.length).toBe(p.args.length);
    expect(gx.compile(gx.add(gx.mul(2, 3), gx.mul(gx.coord(3), 1))).ops.length).toBe(3);
  });
});
