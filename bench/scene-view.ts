// The scene shared by scene.ts and breakdown.ts.
import { Col, Row, Text, VirtualList } from "../src/ui/node.ts";

export let frame = 0;
export const setFrame = (n: number) => { frame = n; };
export const view = () =>
  Col({ padding: 8 },
    Row({ gap: 8, height: 90 }, ...Array.from({ length: 10 }, (_, i) =>
      Col({ width: 118, radius: 14, padding: 10, bg: "#5865f2", shadow: { color: "#00000080", blur: 10, y: 4 }, border: { color: "#ffffff30" } },
        Text(`Card ${i + 1}`)))),
    Col({ height: 10 }),
    VirtualList({
      id: "rows", grow: 1, count: 100_000, itemHeight: 24,
      render: (i) => Row({ padding: [0, 8], gap: 8, align: "center", radius: 6, bg: i % 2 ? "#2b2d31" : "#313338" },
        Text(`#${i}`, { width: 70 }), Text(`frame ${frame} value ${i * 7}`), Text("The quick brown fox jumps over the lazy dog. 0123456789")),
    }));

