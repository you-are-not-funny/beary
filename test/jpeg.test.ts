import { expect, test } from "bun:test";
import { decodeJpeg } from "../src/render/jpeg.ts";
import fixtures from "./jpeg-fixtures.json";

// Files and expected pixels come from Pillow. Chroma is upsampled differently, hence the tolerance.
for (const [name, w, h, data, samples] of fixtures.cases as [string, number, number, string, number[][]][]) {
  test(`jpeg ${name}`, () => {
    const img = decodeJpeg(Buffer.from(data, "base64"));
    expect([img.w, img.h]).toEqual([w, h]);
    [[0, 0], [w >> 1, h >> 1], [w - 1, h - 1]].forEach(([x, y], i) => {
      const p = img.pixels[y! * w + x!]!;
      [(p >> 16) & 255, (p >> 8) & 255, p & 255].forEach((v, c) => expect(Math.abs(v - samples[i]![c]!)).toBeLessThanOrEqual(12));
    });
  });
}
test("jpeg rejects progressive, truncated and non-JPEG input", () => {
  const ok = Buffer.from(fixtures.cases[0]![3] as string, "base64");
  expect(() => decodeJpeg(Buffer.from(fixtures.progressive, "base64"))).toThrow("progressive");
  expect(() => decodeJpeg(ok.subarray(0, 40))).toThrow();
  expect(() => decodeJpeg(Buffer.from("nope"))).toThrow();
});
