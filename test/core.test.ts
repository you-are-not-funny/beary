import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import * as gx from "../src/gpu/expr.ts";
import { argb } from "../src/render/color.ts";
import { encodePng } from "../src/render/png.ts";
import { decodePng } from "../src/render/image.ts";
import { Canvas, intersect } from "../src/render/canvas.ts";
import { decodeEvent } from "../src/platform/events.ts";
import { Col, Image } from "../src/ui/node.ts";
import { font, mount } from "./helpers.ts";

// A CPU version of the mgpu VM, so compiled programs are checked by their result.
function run(e: gx.Expr) {
  const p = gx.compile(e), s: number[] = [], O = gx.Op;
  const one: Record<number, (a: number) => number> = { [O.SIN]: Math.sin, [O.COS]: Math.cos, [O.TANH]: Math.tanh, [O.SQRT]: Math.sqrt,
    [O.ABS]: Math.abs, [O.EXP]: Math.exp, [O.LOG]: Math.log, [O.NEG]: (a) => -a, [O.FLOOR]: Math.floor, [O.CEIL]: Math.ceil, [O.ATAN]: Math.atan };
  const two: Record<number, (a: number, b: number) => number> = { [O.ADD]: (a, b) => a + b, [O.SUB]: (a, b) => a - b, [O.MUL]: (a, b) => a * b,
    [O.DIV]: (a, b) => a / b, [O.POW]: Math.pow, [O.MIN]: Math.min, [O.MAX]: Math.max, [O.LT]: (a, b) => +(a < b), [O.LE]: (a, b) => +(a <= b),
    [O.GT]: (a, b) => +(a > b), [O.GE]: (a, b) => +(a >= b), [O.EQ]: (a, b) => +(a === b), [O.NE]: (a, b) => +(a !== b) };
  p.ops.forEach((op, i) => {
    if (op === O.CONST) s.push(p.consts[p.args[i]!]!);
    else if (op === O.COORD) s.push(7); // every axis reads 7
    else if (op === O.WHERE) { const b = s.pop()!, a = s.pop()!; s.push(s.pop()! ? a : b); }
    else if (one[op]) s.push(one[op]!(s.pop()!));
    else { const b = s.pop()!; s.push(two[op]!(s.pop()!, b)); }
  });
  return s[0]!;
}

describe("shader expressions (x = 7)", () => {
  const x = gx.coord(3);
  test.each<[string, gx.Expr, number]>([
    ["add", x.add(1), 8], ["sub", x.sub(1), 6], ["mul", x.mul(2), 14], ["div", x.div(2), 3.5], ["mod", x.mod(4), 3], ["pow", x.pow(2), 49],
    ["min", x.min(3), 3], ["max", x.max(9), 9], ["lt", x.lt(8), 1], ["le", x.le(6), 0], ["gt", x.gt(6), 1], ["ge", x.ge(8), 0],
    ["sin", x.sin(), Math.sin(7)], ["cos", x.cos(), Math.cos(7)], ["tan", x.tan(), Math.tan(7)], ["sqrt", x.sqrt(), Math.sqrt(7)],
    ["abs", x.neg().abs(), 7], ["floor", x.div(2).floor(), 3], ["exp", x.exp(), Math.exp(7)], ["sigmoid", x.sigmoid(), 1 / (1 + Math.exp(-7))],
    ["clamp", x.clamp(), 1], ["mix", x.mix(9, 0.5), 8], ["where true", gx.where(x.gt(0), 1, 2), 1], ["where false", gx.where(x.lt(0), 1, 2), 2],
    ["reverse sub", gx.sub(10, x), 3], ["reverse div", gx.div(14, x), 2], ["add zero", x.add(0), 7], ["mul one", x.mul(1), 7],
    ["smoothstep", gx.smoothstep(0, 14, x), 0.5], ["round rect", gx.sdRoundRect(x, x, 7, 7, 2, 2, 0), -2], ["rgb", gx.packRgb(1, 0, 1), 0xff00ff],
  ])("%s", (_, e, want) => expect(run(e)).toBeCloseTo(want, 6));
});

describe("color", () => {
  test.each([["#000", 0xff000000], ["#fff", 0xffffffff], ["#123456", 0xff123456], ["#12345680", 0x80123456], ["#ABCDEF", 0xffabcdef]])(
    "%s", (c, v) => expect(argb(c)).toBe(v));
  test.each(["", "red", "#12", "#12345", "#gggggg", "123456"])("rejects %p", (c) => expect(() => argb(c)).toThrow());
});

function png(type: number, row: number[], extra: [string, number[]][] = [], depth = 8) {
  const chunk = (name: string, d: Buffer) => {
    const out = Buffer.alloc(d.length + 12); // the decoder does not check CRCs
    out.writeUInt32BE(d.length, 0); out.write(name, 4); d.copy(out, 8);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(1, 0); head.writeUInt32BE(1, 4); head[8] = depth; head[9] = type;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head),
    ...extra.map(([n, d]) => chunk(n, Buffer.from(d))), chunk("IDAT", deflateSync(Buffer.from(row)))]);
}

describe("png", () => {
  test.each<[string, Buffer, number]>([
    ["gray", png(0, [0, 9]), 0xff090909], ["rgb", png(2, [0, 1, 2, 3]), 0xff010203], ["rgba", png(6, [0, 1, 2, 3, 4]), 0x04010203],
    ["gray+alpha", png(4, [0, 9, 8]), 0x08090909], ["palette", png(3, [0, 0], [["PLTE", [1, 2, 3]], ["tRNS", [5]]]), 0x05010203],
  ])("%s", (_, file, pixel) => expect(decodePng(file).pixels[0]).toBe(pixel));
  test("round trip", () => {
    const px = Uint32Array.from({ length: 12 }, (_, i) => (0xff000000 | (i * 1234567)) >>> 0);
    expect(decodePng(encodePng(px, 4, 3)).pixels).toEqual(px);
  });
  test.each([["text", Buffer.from("hello, world")], ["16-bit", png(2, [0], [], 16)], ["truncated", png(6, [0])], ["filter", png(0, [9, 1])]])(
    "rejects %s", (_, file) => expect(() => decodePng(file)).toThrow());
  test("image widget keeps aspect and blends alpha", () => {
    const img = { pixels: new Uint32Array(8).fill(0x80ff0000), w: 4, h: 2, version: 0 };
    expect(Image(img, { width: 40 }).style.height).toBe(20);
    expect(Image(img, { height: 40 }).style.width).toBe(80);
    const m = mount(() => Col({ align: "start" }, Image(img)));
    expect(m.at(1, 1)).toBe(0xff800000);
    expect(m.at(10, 10)).toBe(0xff000000);
  });
});

describe("events", () => {
  const ev = (type: number) => { const v = new DataView(new ArrayBuffer(128)); v.setUint32(0, type, true); return v; };
  test.each([[0x100, "quit"], [0x400, "move"], [0x401, "down"], [0x402, "up"], [0x403, "wheel"], [0x300, "key"], [0x20d, "leave"], [0x202, "window"], [0x2000, "reset"]])(
    "%p is %s", (code, name) => expect(decodeEvent(ev(code), () => "")?.type as string).toBe(name));
  test("unknown and empty text are ignored", () => {
    expect(decodeEvent(ev(0x999), () => "")).toBeNull();
    expect(decodeEvent(ev(0x303), () => "x")).toBeNull();
  });
});

describe("canvas and font", () => {
  test("gradient, clip and pop", () => {
    const c = new Canvas(10, 10);
    c.fillRect({ x: 0, y: 0, w: 10, h: 10 }, { from: "#000000", to: "#ffffff" });
    expect(c.pixels[0]! & 255).toBeLessThan(c.pixels[90]! & 255);
    c.clear("#000000");
    c.pushClip({ x: 0, y: 0, w: 1, h: 1 }); c.fillRect({ x: 0, y: 0, w: 10, h: 10 }, "#ffffff"); c.popClip();
    expect(c.pixels.filter((p) => p === 0xffffffff).length).toBe(1);
  });
  test("disjoint rects do not intersect", () => expect(intersect({ x: 0, y: 0, w: 1, h: 1 }, { x: 5, y: 5, w: 1, h: 1 }).w).toBe(0));
  test("measure grows and wrap keeps words", () => {
    expect(font.measure("aa", 14)).toBeGreaterThan(font.measure("a", 14));
    expect(font.measure("", 14)).toBe(0);
    const lines = font.wrap("one two three four", 14, 50);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ").split(/\s+/).filter(Boolean)).toEqual(["one", "two", "three", "four"]);
  });
});
