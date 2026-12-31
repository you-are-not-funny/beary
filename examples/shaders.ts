import { App, Col, Row, ScrollView, Shader, Text, gx, type ShaderFn, type Node, type Size } from "../src/index.ts";

const { add, sub, mul, div, sin, clamp, mix, sdRoundRect } = gx;

export const waves: ShaderFn = ({ x, y, t }) => {
  const a = sin(add(div(x, 40), t)), b = sin(add(div(y, 30), mul(t, 1.3)));
  const v = add(0.5, mul(0.25, add(a, b)));
  return [mix(0.12, 0.45, v), mix(0.1, 0.35, v), mix(0.3, 0.95, v)];
};

export const glow: ShaderFn = ({ x, y, w, h }) => {
  const d = sdRoundRect(x, y, w / 2, h / 2, w / 4, h / 5, 16);
  const inside = clamp(sub(0.5, d));
  const halo = div(10, add(10, gx.max(d, 0)));
  return [mix(mul(halo, 0.2), 0.35, inside), mix(mul(halo, 0.3), 0.4, inside), mix(mul(halo, 0.9), 0.95, inside)];
};

export function view({ width }: Size = { width: 800, height: 360 }): Node {
  // Side by side when there is room, stacked when there is not.
  const stacked = width < 560;
  const size = stacked ? { height: 180 } : { grow: 1 };
  const panels = [
    Shader({ id: "waves", ...size, radius: 12, shader: waves, animate: true, resolution: 0.5, fps: 30 }),
    Shader({ id: "glow", ...size, radius: 12, shader: glow }),
  ];
  return ScrollView({ padding: 24, gap: 16 },
    Text("Shaders run on the GPU through mgpu", { size: 20, wrap: true }),
    stacked ? Col({ gap: 16 }, panels) : Row({ gap: 16, height: 220 }, panels),
    Text("One panel animates. The other is computed once and cached.", { wrap: true, color: "#949ba4" }));
}

if (import.meta.main) await new App({ title: "Beary shaders", width: 800, height: 360 }).run(view);
