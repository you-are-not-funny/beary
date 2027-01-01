import type { Image as Bitmap, Painter, Paint, Rect } from "../render/canvas.ts";
import type { Color } from "../render/color.ts";
import type { Font } from "../text/font.ts";
import type { UiEvent } from "../platform/events.ts";
import type { ShaderFn } from "../gpu/shader.ts";

export interface Style {
  /** Stable identity for focus, scroll and hover. Set it on anything in a list that reorders. */
  id?: string;
  width?: number;
  /** A growing or shrinking child of a Row never gets narrower than this. */
  minWidth?: number;
  /** Never wider than this. To center it, put it in a Row with justify: "center". */
  maxWidth?: number;
  /** Right click. Usually calls openMenu(). */
  onContextMenu?: () => void;
  /** Accessible name, when the visible text does not describe the node. */
  label?: string;
  /** Shown while the pointer is over the node. */
  tooltip?: string;
  /** Press and drag: receives the horizontal position from 0 to 1. */
  onDrag?: (fraction: number) => void;
  /** Left and Right while focused. */
  onArrow?: (step: 1 | -1) => void;
  height?: number;
  /** Share of leftover space along the parent's main axis. */
  grow?: number;
  /** All sides, or [vertical, horizontal]. */
  padding?: number | [number, number];
  gap?: number;
  align?: "stretch" | "start" | "center" | "end";
  justify?: "start" | "center" | "end" | "between";
  bg?: Paint;
  hoverBg?: Paint;
  activeBg?: Paint;
  radius?: number;
  border?: { color: Color; width?: number };
  shadow?: { color: Color; blur: number; y?: number };
  onClick?: () => void;
}

export interface TextStyle extends Style { size?: number; color?: Color; wrap?: boolean }
export interface InputProps extends Style {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: (value: string) => void;
  placeholder?: string;
  size?: number;
  color?: Color;
  autoFocus?: boolean;
  /** Enter submits, Shift+Enter adds a line. The box grows up to maxLines. */
  multiline?: boolean;
  maxLines?: number;
}
export interface ScrollProps extends Style { stickToBottom?: boolean }
export interface PaintContext { canvas: Painter; font: Font; rect: Rect; hovered: boolean; time: number }
export interface CustomProps extends Style {
  paint: (ctx: PaintContext) => void;
  /** Pointer and wheel events over the widget, with coordinates relative to it. Return true to redraw. */
  onEvent?: (event: UiEvent, rect: Rect) => boolean | void;
  animate?: boolean;
}
export interface ShaderProps extends Style {
  shader: ShaderFn;
  animate?: boolean;
  /** Fraction of native resolution to compute, 0.1..1. The GPU scales the result up. */
  resolution?: number;
  /** Limit how often an animated shader is recomputed. */
  fps?: number;
}
export interface VirtualProps extends Style {
  count: number;
  itemHeight: number;
  render: (index: number) => Node;
  stickToBottom?: boolean;
}

/** The window size in layout units, passed to the view so it can adapt. */
export interface Size { width: number; height: number }

export type Node =
  | { kind: "box"; dir: "row" | "column"; style: Style; children: Node[]; scroll?: boolean; stick?: boolean; focusable?: boolean }
  | { kind: "text"; style: TextStyle; text: string }
  | { kind: "input"; style: InputProps }
  | { kind: "custom"; style: CustomProps }
  | { kind: "virtual"; style: VirtualProps }
  | { kind: "shader"; style: ShaderProps }
  | { kind: "image"; style: Style; image: Bitmap };

/** Strings and numbers become Text; arrays are flattened; false, null and undefined are skipped. */
export type Child = Node | string | number | null | undefined | boolean | Child[];
function list(children: Child[], out: Node[] = []): Node[] {
  for (const c of children) {
    if (Array.isArray(c)) list(c, out);
    else if (typeof c === "string" || typeof c === "number") out.push(Text(String(c)));
    else if (c && typeof c === "object") out.push(c);
  }
  return out;
}

export const Row = (style: Style, ...children: Child[]): Node => ({ kind: "box", dir: "row", style, children: list(children) });
export const Col = (style: Style, ...children: Child[]): Node => ({ kind: "box", dir: "column", style, children: list(children) });
export const Text = (text: string, style: TextStyle = {}): Node => ({ kind: "text", text, style });
export const Button = (label: string, action: TextStyle | (() => void) = {}): Node => {
  const style: TextStyle = typeof action === "function" ? { onClick: action } : action;
  return {
  kind: "box", dir: "row", focusable: true,
  style: { padding: [8, 14], radius: 8, align: "center", justify: "center", bg: "#5865f2", hoverBg: "#4752c4", activeBg: "#3c45a5", ...style },
  children: [Text(label, { size: style.size, color: style.color ?? "#ffffff" })],
  };
};
export const TextInput = (props: InputProps): Node => ({ kind: "input", style: props });
export const ScrollView = (style: ScrollProps, ...children: Child[]): Node => ({
  kind: "box", dir: "column", style, scroll: true, stick: style.stickToBottom, children: list(children),
});
/** A scroll view that only builds the rows on screen. All rows share one height. */
export const VirtualList = (props: VirtualProps): Node => ({ kind: "virtual", style: props });
export const Spacer = (grow = 1): Node => Col({ grow });
export const Custom = (props: CustomProps): Node => ({ kind: "custom", style: props });
export const Shader = (props: ShaderProps): Node => ({ kind: "shader", style: props });

export const Checkbox = (label: string, checked: boolean, onChange: (checked: boolean) => void, style: Style = {}): Node => ({
  kind: "box", dir: "row", focusable: true,
  style: { gap: 8, padding: 4, radius: 6, align: "center", onClick: () => onChange(!checked), ...style },
  children: [
    Col({ width: 18, height: 18, radius: 4, padding: 4, bg: "#80848e" }, checked && Col({ height: 10, radius: 2, bg: "#ffffff" })),
    Text(label),
  ],
});
/** value is 0..1. */
export const Progress = (value: number, style: Style = {}): Node => {
  const v = Math.max(0, Math.min(1, value || 0));
  return Row({ height: 8, radius: 4, bg: "#80848e", ...style },
    v > 0 && Col({ grow: v, radius: 4, bg: "#5865f2" }), v < 1 && Col({ grow: 1 - v }));
};

const memos = new Map<string, { deps: unknown[]; node: Node; used: boolean; owner: object | null }>();
let scope: object | null = null;
/** The window whose view is being built. */
export const setMemoScope = (owner: object | null) => (scope = owner);
/** Called after each frame: forgets entries the frame did not ask for. */
export function sweepMemos(owner: object | null = null) {
  for (const [key, entry] of memos) {
    if (entry.owner !== owner) continue; // another window's entry
    if (entry.used) entry.used = false;
    else memos.delete(key);
  }
}
/** Reuses a subtree until a dependency changes. Keys are global, so make them unique. */
export function memo(key: string, deps: unknown[], build: () => Node): Node {
  const hit = memos.get(key);
  if (hit && hit.deps.length === deps.length && deps.every((d, i) => Object.is(d, hit.deps[i]))) {
    hit.used = true;
    hit.owner = scope;
    return hit.node;
  }
  const node = build();
  memos.set(key, { deps: [...deps], node, used: true, owner: scope });
  return node;
}

/** Natural size by default; give one of width or height to keep the aspect ratio. */
export const Image = (image: Bitmap, style: Style = {}): Node => {
  const width = style.width ?? (style.height !== undefined ? (style.height * image.w) / image.h : image.w);
  return { kind: "image", image, style: { ...style, width, height: style.height ?? (width * image.h) / image.w } };
};

/** As many equal columns as fit: pass the available width, usually from the view's size. */
export function Grid(width: number, { minItemWidth, gap = 0, ...style }: Style & { minItemWidth: number }, ...children: Child[]): Node {
  const items = list(children), columns = Math.max(1, Math.floor((width + gap) / (minItemWidth + gap)));
  const rows: Node[] = [];
  for (let i = 0; i < items.length; i += columns) {
    rows.push(Row({ gap }, Array.from({ length: columns }, (_, c) => Col({ grow: 1 }, items[i + c]))));
  }
  return Col({ gap, ...style }, rows);
}

const unit = (v: number) => Math.max(0, Math.min(1, v || 0));
/** value is 0..1. Drag it, or focus it and use Left and Right. */
export function Slider(value: number, onChange: (value: number) => void, style: Style = {}): Node {
  const v = unit(value);
  return {
    kind: "box", dir: "column", focusable: true, children: [Progress(v)],
    style: { padding: [6, 0], onClick: () => {}, onDrag: onChange, onArrow: (step) => onChange(unit(Math.round((v + step * 0.05) * 100) / 100)), ...style },
  };
}
export const Radio = (label: string, selected: boolean, onSelect: () => void, style: Style = {}): Node => ({
  kind: "box", dir: "row", focusable: true,
  style: { gap: 8, padding: 4, radius: 6, align: "center", onClick: onSelect, ...style },
  children: [Col({ width: 18, height: 18, radius: 9, padding: 4, bg: "#80848e" }, selected && Col({ height: 10, radius: 5, bg: "#ffffff" })), Text(label)],
});
