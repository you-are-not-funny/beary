import { setMemoScope, Col } from "./node.ts";
import * as menu from "./menu.ts";
import { sweepMemos } from "./node.ts";
import type { Size } from "./node.ts";
import { Canvas, type Painter, type Rect } from "../render/canvas.ts";
import type { Color } from "../render/color.ts";
import type { Font } from "../text/font.ts";
import { Scan, type UiEvent } from "../platform/events.ts";
import type { Cursor } from "../platform/window.ts";
import { ShaderSurface } from "../gpu/shader.ts";
import type { InputProps, Node } from "./node.ts";
import { DEFAULT_SIZE, INPUT_PAD, Layout, type Laid, type ScrollState } from "./layout.ts";

export interface Clipboard { readClipboard(): string; writeClipboard(text: string): void }
interface EditState { cursor: number; anchor: number; shift: number; scrollY: number; width: number }

const contains = (r: Rect, x: number, y: number) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

/** Retained UI state plus event dispatch and painting. Has no window or SDL dependency. */
export interface AccessibleNode { role: string; name: string; value?: string; focused: boolean; bounds: Rect; children: AccessibleNode[] }

export class UiRoot {
  dirty = true;
  animating = false;
  cursor: Cursor = "default";
  /** Caret of the focused input in pixels, for IME placement. */
  caret: { x: number; y: number; h: number } | null = null;
  private composing = "";
  private width = 1;
  private height = 1;
  private tree: Laid | null = null;
  private scrolls = new Map<string, ScrollState>();
  private edits = new Map<string, EditState>();
  private shaders = new Map<string, ShaderSurface>();
  private hoverPath = "";
  private layout: Layout;
  private pointer = { x: -1, y: -1 };
  private pressed: string | null = null;
  private focused: string | null = null;
  private keyboardFocus = false;
  private drag: { key: string; grab: number } | null = null;

  constructor(
    private view: (size: Size) => Node,
    private font: Font,
    private clipboard: Clipboard = { readClipboard: () => "", writeClipboard: () => {} },
    private background: Color = "#1e1f22",
    readonly canvas: Painter = new Canvas(1, 1),
  ) {
    this.layout = new Layout(font, this.scrolls);
  }

  /** Size in physical pixels, plus the display scale. */
  resize(pw: number, ph: number, scale = 1) {
    if (pw === this.canvas.width && ph === this.canvas.height && scale === this.canvas.scale) return;
    this.canvas.resize(pw, ph, scale);
    this.width = pw / scale;
    this.height = ph / scale;
    this.invalidate();
  }

  /** Call after changing state outside an event handler. */
  invalidate() {
    this.tree = null;
    this.dirty = true;
  }

  /** Roles, names and positions of what is on screen, for tests and assistive tools. */
  accessibilityTree(node = this.ensure()): AccessibleNode {
    const n = node.node, style = n.style as { onClick?: unknown; onDrag?: unknown; tooltip?: string; label?: string; value?: string; placeholder?: string };
    const textOf = (l: Laid): string => (l.node.kind === "text" ? l.node.text : l.children.map(textOf).join(" ").trim());
    const role = n.kind === "input" ? "textbox" : n.kind === "image" ? "image" : n.kind === "text" ? "text"
      : style.onDrag ? "slider" : style.onClick ? "button" : "group";
    const name = style.label ?? (role === "textbox" ? style.placeholder ?? "" : role === "group" ? "" : textOf(node) || (style.tooltip ?? ""));
    return {
      role, name, bounds: node.rect, focused: node.key === this.focused,
      ...(role === "textbox" ? { value: style.value ?? "" } : {}),
      // A button's or slider's contents are already its name.
      children: role === "button" || role === "slider" ? [] : node.children.map((c) => this.accessibilityTree(c)),
    };
  }

  private ensure(): Laid {
    if (this.tree) return this.tree;
    const screen = { x: 0, y: 0, w: this.width, h: this.height };
    this.layout.begin();
    setMemoScope(this);
    this.tree = this.layout.arrange(this.view({ width: this.width, height: this.height }), screen, screen, "root");
    sweepMemos(this);
    setMemoScope(null);
    if (menu.current && (menu.current.owner ?? this) === this) {
      const m = menu.current;
      // Fix the position when first shown, so the menu does not follow the pointer.
      m.x ??= Math.max(0, this.pointer.x);
      m.y ??= Math.max(0, this.pointer.y);
      const w = Math.min(this.width, Math.max(160, ...m.items.map((i) => this.font.measure(i.label, DEFAULT_SIZE) + 40)));
      const h = Math.min(this.height, m.items.length * menu.ITEM_HEIGHT + 8);
      const rect = { x: Math.max(0, Math.min(m.x, this.width - w)), y: Math.max(0, Math.min(m.y, this.height - h)), w, h };
      this.tree.children.push(this.layout.arrange(menu.menuNode(m, h), rect, screen, "menu"));
    }
    // Only stateful nodes need tracking; hashing every key each frame is wasted work.
    const tip = !menu.current && this.tipKey ? this.find(this.tipKey, this.tree)?.node.style.tooltip : undefined;
    if (tip) {
      const w = Math.min(this.width, this.font.measure(tip, DEFAULT_SIZE) + 20), h = this.font.lineHeight(DEFAULT_SIZE) + 12;
      // Below the pointer, or above it near the bottom edge, so it never sits under the pointer.
      const y = this.pointer.y + 18 + h > this.height ? this.pointer.y - h - 8 : this.pointer.y + 18;
      const rect = { x: Math.max(0, Math.min(this.pointer.x, this.width - w)), y, w, h };
      this.tree.children.push(this.layout.arrange(Col({ padding: [6, 10], radius: 6, bg: "#111214" }, tip), rect, screen, "tooltip"));
    }
    const seen = new Set<string>();
    const walk = (l: Laid) => {
      const n = l.node;
      if (n.kind === "input" || n.kind === "shader" || l.content !== undefined || (n.kind === "box" && n.focusable)) seen.add(l.key);
      if (n.kind === "input" && !this.edits.has(l.key)) {
        const end = n.style.value.length;
        this.edits.set(l.key, { cursor: end, anchor: end, shift: 0, scrollY: 0, width: l.rect.w });
        if (n.style.autoFocus && !this.focused) this.focused = l.key;
      }
      for (const c of l.children) walk(c);
    };
    walk(this.tree);
    for (const map of [this.scrolls, this.edits, this.shaders]) {
      for (const [key, value] of map) {
        if (seen.has(key)) continue;
        if (value instanceof ShaderSurface) value.dispose();
        map.delete(key);
      }
    }
    if (this.focused && !seen.has(this.focused)) this.focused = null;
    return this.tree;
  }

  /** Nodes under a point, deepest first. */
  private hit(x: number, y: number, node = this.ensure()): Laid[] {
    if (!contains(node.clip, x, y)) return [];
    for (let i = node.children.length - 1; i >= 0; i--) {
      const path = this.hit(x, y, node.children[i]!);
      if (path.length) return [...path, node];
    }
    return [node];
  }

  private find(key: string | null, node = this.ensure()): Laid | null {
    if (node.key === key) return node;
    for (const c of node.children) {
      const found = this.find(key, c);
      if (found) return found;
    }
    return null;
  }

  private clickable(path: Laid[]) {
    return path.find((l) => l.node.kind === "input" || l.node.style.onClick);
  }

  private scrollbar(l: Laid): { track: Rect; thumb: Rect; ratio: number } | null {
    if (l.content === undefined || l.content <= l.rect.h) return null;
    const { x, y, w, h } = l.rect;
    const size = Math.max(24, (h * h) / l.content);
    const ratio = (l.content - h) / Math.max(1, h - size);
    const offset = this.scrolls.get(l.key)!.offset;
    return { track: { x: x + w - 10, y, w: 10, h }, thumb: { x: x + w - 7, y: y + offset / ratio, w: 5, h: size }, ratio };
  }

  private scrollTo(l: Laid, offset: number) {
    const state = this.scrolls.get(l.key)!, limit = Math.max(0, l.content! - l.rect.h);
    state.offset = Math.max(0, Math.min(limit, offset));
    state.atBottom = state.offset >= limit - 1;
    this.invalidate();
  }

  private lines(p: InputProps, value: string, width: number): [number, number][] {
    return p.multiline ? this.font.lineRanges(value, p.size ?? DEFAULT_SIZE, width - INPUT_PAD * 2) : [[0, value.length]];
  }

  private lineOf(lines: [number, number][], index: number) {
    let i = lines.length - 1;
    while (i > 0 && lines[i]![0] > index) i--;
    return i;
  }

  /** Character index nearest to horizontal offset `target` within one line. */
  private indexInLine(p: InputProps, [start, end]: [number, number], target: number): number {
    let index = start, before = 0;
    for (const ch of p.value.slice(start, end)) {
      const after = before + this.font.measure(ch, p.size ?? DEFAULT_SIZE);
      if (target < (before + after) / 2) break;
      before = after;
      index += ch.length;
    }
    return index;
  }

  private indexAt(l: Laid, x: number, y: number): number {
    const p = (l.node as { style: InputProps }).style, state = this.edits.get(l.key)!;
    const lines = this.lines(p, p.value, l.rect.w), lh = this.font.lineHeight(p.size ?? DEFAULT_SIZE);
    const row = p.multiline ? Math.max(0, Math.min(lines.length - 1, Math.floor((y - l.rect.y - 10 + state.scrollY) / lh))) : 0;
    return this.indexInLine(p, lines[row]!, x - l.rect.x - INPUT_PAD + state.shift);
  }

  /** Handles what an open menu or a right click takes over. True means the event is used up. */
  private handleMenu(e: UiEvent): boolean {
    if (e.type === "down") {
      const path = this.hit(e.x, e.y);
      if (menu.current && !path.some((l) => l.key === "menu")) { menu.closeMenu(); this.invalidate(); return true; }
      if (e.button === 3) {
        this.pointer = { x: e.x, y: e.y };
        const target = path.find((l) => l.node.style.onContextMenu);
        target?.node.style.onContextMenu!();
        this.invalidate();
        return true;
      }
    } else if (menu.current && (e.type === "key" || e.type === "text" || e.type === "compose")) {
      // An open menu owns the keyboard.
      if (e.type === "key") {
        const item = menu.current.items[menu.current.index];
        if (e.scancode === Scan.Down) menu.move(1);
        else if (e.scancode === Scan.Up) menu.move(-1);
        else if (e.scancode === Scan.Escape || e.scancode === Scan.Left) menu.back();
        else if (item && (e.scancode === Scan.Return || e.scancode === Scan.Space || (e.scancode === Scan.Right && item.submenu))) menu.choose(item);
      }
      this.invalidate();
      return true;
    } else if (menu.current && e.type === "wheel") {
      menu.closeMenu();
      this.invalidate();
      return true;
    }
    return false;
  }

  private sliding: string | null = null;
  private tipKey: string | null = null;

  /** Dragging and arrow keys for sliders. True means the event is used up. */
  private handleSlide(e: UiEvent): boolean {
    const slide = (l: Laid | null | undefined, x: number) => {
      if (!l?.node.style.onDrag) return;
      l.node.style.onDrag(Math.max(0, Math.min(1, (x - l.rect.x) / Math.max(1, l.rect.w))));
      this.invalidate();
    };
    if (e.type === "down" && e.button === 1) {
      const target = this.hit(e.x, e.y).find((l) => l.node.style.onDrag);
      this.sliding = target?.key ?? null;
      slide(target, e.x);
    } else if (e.type === "up") this.sliding = null;
    else if (e.type === "move") {
      if (this.sliding) slide(this.find(this.sliding), e.x);
      const tip = this.hit(e.x, e.y).find((l) => l.node.style.tooltip)?.key ?? null;
      if (tip !== this.tipKey) { this.tipKey = tip; this.invalidate(); }
    } else if (e.type === "leave" && this.tipKey) { this.tipKey = null; this.invalidate(); }
    else if (e.type === "key" && this.focused && (e.scancode === Scan.Left || e.scancode === Scan.Right)) {
      const arrow = this.find(this.focused)?.node.style.onArrow;
      if (arrow) {
        arrow(e.scancode === Scan.Right ? 1 : -1);
        this.invalidate();
        return true;
      }
    }
    return false;
  }

  handle(e: UiEvent) {
    menu.setActive(this);
    try {
      this.dispatch(e);
    } finally {
      menu.setActive(null);
    }
  }

  private dispatch(e: UiEvent) {
    if (this.handleMenu(e) || this.handleSlide(e)) return;
    switch (e.type) {
      case "window": case "reset": this.dirty = true; break;
      case "leave": this.pointer = { x: -1, y: -1 }; this.dirty = true; break;
      case "move": this.onMove(e); break;
      case "down": if (e.button === 1) this.onDown(e); break;
      case "up": if (e.button === 1) this.onUp(e); break;
      case "wheel": this.onWheel(e); break;
      case "text": this.composing = ""; this.edit((p, s) => this.insert(p, s, e.text)); break;
      case "compose": this.composing = e.text; this.dirty = true; break;
      case "key": if (!this.composing) this.onKey(e); break;
    }
    if ((e.type === "move" || e.type === "down" || e.type === "up" || e.type === "wheel")) this.forward(e);
  }

  private forward(e: Extract<UiEvent, { x: number }>) {
    const target = this.hit(e.x, e.y).find((l) => l.node.kind === "custom");
    if (target?.node.kind === "custom" && target.node.style.onEvent) {
      const local = { ...e, x: e.x - target.rect.x, y: e.y - target.rect.y };
      if (target.node.style.onEvent(local, target.rect)) this.invalidate();
    }
  }

  private onMove({ x, y }: { x: number; y: number }) {
    this.pointer = { x, y };
    const dragged = this.drag && this.find(this.drag.key);
    if (dragged) {
      if (dragged.node.kind === "input") this.edits.get(dragged.key)!.cursor = this.indexAt(dragged, x, y);
      else {
        const bar = this.scrollbar(dragged);
        if (bar) this.scrollTo(dragged, (y - this.drag!.grab - dragged.rect.y) * bar.ratio);
      }
    }
    const path = this.hit(x, y), target = this.clickable(path);
    // Moving within the same widgets changes nothing on screen.
    const hover = path.map((l) => (l.node.style.hoverBg || l.node.style.activeBg || l.node.kind === "custom" ? l.key : "")).join("|");
    if (hover !== this.hoverPath || this.drag) this.dirty = true;
    this.hoverPath = hover;
    this.cursor = target ? (target.node.kind === "input" ? "text" : "pointer") : "default";
  }

  private onDown({ x, y, clicks }: { x: number; y: number; clicks: number }) {
    this.pointer = { x, y };
    this.dirty = true;
    this.keyboardFocus = false;
    const path = this.hit(x, y);
    for (const l of path) {
      const bar = this.scrollbar(l);
      if (bar && contains(bar.track, x, y)) {
        this.drag = { key: l.key, grab: contains(bar.thumb, x, y) ? y - bar.thumb.y : bar.thumb.h / 2 };
        this.onMove({ x, y });
        return;
      }
    }
    const target = this.clickable(path);
    this.pressed = target?.key ?? null;
    this.focused = target?.node.kind === "input" ? target.key : null;
    if (target?.node.kind === "input") {
      const state = this.edits.get(target.key)!;
      state.cursor = state.anchor = this.indexAt(target, x, y);
      if (clicks >= 2) { state.anchor = 0; state.cursor = target.node.style.value.length; }
      else this.drag = { key: target.key, grab: 0 };
    }
  }

  private onUp({ x, y }: { x: number; y: number }) {
    const target = this.clickable(this.hit(x, y));
    const click = target && target.key === this.pressed ? target.node.style.onClick : undefined;
    this.pressed = this.drag = null;
    this.dirty = true;
    if (click) { click(); this.invalidate(); }
  }

  private onWheel({ x, y, dy }: { x: number; y: number; dy: number }) {
    for (const l of this.hit(x, y)) {
      if (!this.scrollbar(l)) continue;
      const state = this.scrolls.get(l.key)!, before = state.offset;
      this.scrollTo(l, before - dy * 48);
      if (state.offset !== before) return; // otherwise let an outer view scroll
    }
  }

  private edit(change: (p: InputProps, s: EditState) => void) {
    const l = this.focused ? this.find(this.focused) : null;
    if (l?.node.kind !== "input") return;
    const p = l.node.style, state = this.edits.get(l.key)!;
    state.cursor = Math.min(state.cursor, p.value.length);
    state.anchor = Math.min(state.anchor, p.value.length);
    change(p, state);
    this.invalidate();
  }

  private insert(p: InputProps, s: EditState, text: string) {
    const clean = p.multiline ? text.replace(/\r\n?/g, "\n").replace(/\t/g, "  ") : text.replace(/[\r\n\t]+/g, " ");
    const a = Math.min(s.cursor, s.anchor), b = Math.max(s.cursor, s.anchor);
    s.cursor = s.anchor = a + clean.length;
    p.onChange(p.value.slice(0, a) + clean + p.value.slice(b));
  }

  private onKey(e: Extract<UiEvent, { type: "key" }>) {
    if (e.scancode === Scan.Tab) return this.cycleFocus(e.shift ? -1 : 1);
    if (e.scancode === Scan.Escape) { this.focused = null; this.dirty = true; return; }
    const current = this.focused ? this.find(this.focused) : null;
    if (current && current.node.kind !== "input") {
      if (e.scancode === Scan.Return || e.scancode === Scan.Space) { current.node.style.onClick?.(); this.invalidate(); }
      return;
    }
    this.edit((p, s) => {
      const v = p.value, selected = s.cursor !== s.anchor;
      const range = () => v.slice(Math.min(s.cursor, s.anchor), Math.max(s.cursor, s.anchor));
      // Step by code point so surrogate pairs stay together; ctrl steps by word.
      const step = (from: number, dir: -1 | 1) => {
        if (e.ctrl) {
          const m = dir < 0 ? v.slice(0, from).match(/\S*\s*$/) : v.slice(from).match(/^\s*\S*/);
          return from + dir * m![0].length;
        }
        const cp = v.codePointAt(dir < 0 ? from - 2 : from);
        return Math.max(0, Math.min(v.length, from + dir * (cp !== undefined && cp > 0xffff ? 2 : 1)));
      };
      const moveTo = (i: number) => { s.cursor = i; if (!e.shift) s.anchor = i; };
      const lines = this.lines(p, v, s.width), row = this.lineOf(lines, s.cursor);
      const vertical = (to: number) => {
        if (to < 0) return moveTo(0);
        if (to >= lines.length) return moveTo(v.length);
        const size = p.size ?? DEFAULT_SIZE;
        moveTo(this.indexInLine(p, lines[to]!, this.font.measure(v.slice(lines[row]![0], s.cursor), size)));
      };
      if (e.scancode === Scan.Return && p.multiline && e.shift) this.insert(p, s, "\n");
      else if (e.scancode === Scan.Return) p.onSubmit?.(v);
      else if (e.scancode === Scan.Up && p.multiline) vertical(row - 1);
      else if (e.scancode === Scan.Down && p.multiline) vertical(row + 1);
      else if (e.scancode === Scan.Left) moveTo(selected && !e.shift ? Math.min(s.cursor, s.anchor) : step(s.cursor, -1));
      else if (e.scancode === Scan.Right) moveTo(selected && !e.shift ? Math.max(s.cursor, s.anchor) : step(s.cursor, 1));
      else if (e.scancode === Scan.Home) moveTo(lines[row]![0]);
      else if (e.scancode === Scan.End) moveTo(lines[row]![1]);
      else if (e.scancode === Scan.Backspace || e.scancode === Scan.Delete) {
        if (!selected) s.anchor = step(s.cursor, e.scancode === Scan.Backspace ? -1 : 1);
        this.insert(p, s, "");
      } else if (e.ctrl && e.key === 97) { s.anchor = 0; s.cursor = v.length; }
      else if (e.ctrl && (e.key === 99 || e.key === 120) && selected) {
        this.clipboard.writeClipboard(range());
        if (e.key === 120) this.insert(p, s, "");
      } else if (e.ctrl && e.key === 118) this.insert(p, s, this.clipboard.readClipboard());
    });
  }

  private cycleFocus(dir: number) {
    const keys: string[] = [];
    const walk = (l: Laid) => {
      if (l.node.kind === "input" || (l.node.kind === "box" && l.node.focusable)) keys.push(l.key);
      l.children.forEach(walk);
    };
    walk(this.ensure());
    if (!keys.length) return;
    const at = this.focused ? keys.indexOf(this.focused) : -1;
    this.focused = keys[at < 0 ? (dir > 0 ? 0 : keys.length - 1) : (at + dir + keys.length) % keys.length]!;
    this.keyboardFocus = true;
    this.dirty = true;
  }

  render(time = 0) {
    const tree = this.ensure();
    this.animating = false;
    this.caret = null;
    this.canvas.clear(this.background);
    const hovered = new Set(this.hit(this.pointer.x, this.pointer.y, tree));
    this.paint(tree, hovered, time);
    this.dirty = false;
  }

  private paint(l: Laid, hovered: Set<Laid>, time: number) {
    if (l.clip.w <= 0 || l.clip.h <= 0) {
      if (!l.node.style.shadow) return;
    }
    const c = this.canvas, n = l.node, s = n.style, r = l.rect, radius = s.radius ?? 0;
    const over = hovered.has(l);
    if (s.shadow) c.shadow(r, s.shadow.color, s.shadow.blur, radius, s.shadow.y ?? 0);
    const bg = this.pressed === l.key && over && s.activeBg ? s.activeBg : over && s.hoverBg ? s.hoverBg : s.bg;
    if (bg) c.fillRect(r, bg, radius);

    if (n.kind === "text") {
      const size = n.style.size ?? DEFAULT_SIZE, lh = this.font.lineHeight(size);
      c.pushClip(r);
      l.lines!.forEach((line, i) => this.font.draw(c, line, r.x, r.y + i * lh, size, n.style.color ?? "#dbdee1"));
      c.popClip();
    } else if (n.kind === "input") this.paintInput(l, n.style);
    else if (n.kind === "custom") {
      c.pushClip(r);
      n.style.paint({ canvas: c, font: this.font, rect: r, hovered: over, time });
      c.popClip();
      this.animating ||= !!n.style.animate;
    } else if (n.kind === "image") c.image(r, n.image, radius);
    else if (n.kind === "shader" && l.clip.w > 0 && l.clip.h > 0) {
      let surface = this.shaders.get(l.key);
      if (!surface) this.shaders.set(l.key, (surface = new ShaderSurface()));
      const size = c.imageSize(r), res = Math.max(0.1, Math.min(1, n.style.resolution ?? 1));
      const fps = n.style.fps, t = !n.style.animate ? 0 : fps ? Math.floor(time * fps) / fps : time;
      const image = surface.render(n.style.shader, Math.round(size.w * res), Math.round(size.h * res), c.scale * res, t);
      if (image) c.image(r, image, radius);
      else c.fillRect(r, "#3f4147", radius);
      this.animating ||= !!n.style.animate && !!image;
    }

    if (l.children.length) {
      c.pushClip(r);
      for (const child of l.children) this.paint(child, hovered, time);
      c.popClip();
    }
    const bar = this.scrollbar(l);
    if (bar) c.fillRect(bar.thumb, "#ffffff40", 2.5);
    if (s.border) c.strokeRect(r, s.border.color, s.border.width ?? 1, radius);
    if (this.keyboardFocus && this.focused === l.key && n.kind === "box") c.strokeRect(r, "#ffffff", 2, radius);
  }

  private paintInput(l: Laid, p: InputProps) {
    const c = this.canvas, r = l.rect, size = p.size ?? DEFAULT_SIZE, lh = this.font.lineHeight(size);
    const state = this.edits.get(l.key)!, focused = this.focused === l.key;
    state.width = r.w;
    let cursor = Math.min(state.cursor, p.value.length);
    const anchor = Math.min(state.anchor, p.value.length), composing = focused ? this.composing : "";
    // IME text in progress is shown at the caret but is not part of the value yet.
    const value = composing ? p.value.slice(0, cursor) + composing + p.value.slice(cursor) : p.value;
    const start = cursor;
    cursor += composing.length;
    const lines = this.lines(p, value, r.w), row = this.lineOf(lines, cursor), room = r.w - INPUT_PAD * 2;
    const at = (index: number, line: number) => this.font.measure(value.slice(lines[line]![0], index), size);
    const caret = at(cursor, row);
    // Keep the caret visible.
    state.shift = p.multiline ? 0 : Math.max(0, Math.min(Math.max(state.shift, caret - room), caret));
    const visible = r.h - 20;
    state.scrollY = p.multiline ? Math.max(0, Math.min(Math.max(state.scrollY, (row + 1) * lh - visible), row * lh)) : 0;
    const x = r.x + INPUT_PAD - state.shift, top = p.multiline ? r.y + 10 - state.scrollY : r.y + (r.h - lh) / 2;
    c.pushClip({ x: r.x + INPUT_PAD - 1, y: r.y + 2, w: room + 2, h: r.h - 4 });
    const mark = (from: number, to: number, color: Color, offset: number, height: number) => {
      lines.forEach(([a, b], i) => {
        const lo = Math.max(from, a), hi = Math.min(to, b);
        if (hi > lo) c.fillRect({ x: x + at(lo, i), y: top + i * lh + offset, w: at(hi, i) - at(lo, i), h: height }, color);
      });
    };
    if (focused && !composing && cursor !== anchor) mark(Math.min(cursor, anchor), Math.max(cursor, anchor), "#5865f280", 0, lh);
    if (value) {
      lines.forEach(([a, b], i) => {
        const y = top + i * lh;
        if (y + lh > r.y && y < r.y + r.h) this.font.draw(c, value.slice(a, b), x, y, size, p.color ?? "#f2f3f5");
      });
    } else if (p.placeholder) this.font.draw(c, p.placeholder, x, top, size, "#80848e");
    if (composing) mark(start, cursor, "#f2f3f5", lh - 2, 1);
    if (focused) {
      const cy = top + row * lh;
      c.fillRect({ x: x + caret, y: cy + 1, w: 1.5, h: lh - 2 }, "#f2f3f5");
      this.caret = { x: (x + caret) * c.scale, y: cy * c.scale, h: lh * c.scale };
    }
    c.popClip();
  }

  dispose() {
    for (const s of this.shaders.values()) s.dispose();
    this.shaders.clear();
  }
}
