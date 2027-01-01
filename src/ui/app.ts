import { writeFileSync } from "node:fs";
import { Window } from "../platform/window.ts";
import { encodePng } from "../render/png.ts";
import { Font } from "../text/font.ts";
import { UiRoot } from "./root.ts";
import { listeners } from "./state.ts";
import type { Node, Size } from "./node.ts";
import type { Color } from "../render/color.ts";
import { Canvas } from "../render/canvas.ts";
import { GpuPainter } from "../render/gpu.ts";

export interface AppOptions { title?: string; width?: number; height?: number; font?: string;
  background?: Color;
  /** The window cannot be resized below this. */
  minWidth?: number;
  minHeight?: number;
  /** The window cannot be resized or maximized beyond this. */
  maxWidth?: number;
  maxHeight?: number;
  /** false fixes the window at width by height. */
  resizable?: boolean;
  /** "gpu" (default) draws through the graphics API; "software" rasterizes on the CPU. */
  renderer?: "gpu" | "software";
  /** Force an SDL render driver such as "direct3d12", "direct3d11", "vulkan" or "opengl". */
  driver?: string;
  vsync?: boolean;
}

export class App {
  private ui: UiRoot | null = null;
  private window: Window | null = null;
  private running = false;
  private start = 0;
  private frameMs = 0;

  private get time() { return (performance.now() - this.start) / 1000; }

  constructor(private options: AppOptions = {}) {}

  /** Redraw after state changes made outside event handlers (timers, fetch, sockets). */
  invalidate() { this.ui?.invalidate(); }

  quit() { this.running = false; }

  /** Draws the current state and returns its pixels without showing it. */
  capture(): { pixels: Uint32Array; w: number; h: number } | null {
    const ui = this.ui, window = this.window;
    if (!ui || !window) return null;
    ui.render(this.time);
    const p = ui.canvas;
    if (p instanceof Canvas) return { pixels: p.pixels, w: p.width, h: p.height };
    if (p instanceof GpuPainter) p.end();
    const shot = window.readPixels();
    ui.invalidate(); // the captured frame was not shown
    return shot;
  }

  screenshot(path: string) {
    const s = this.capture();
    if (s) writeFileSync(path, encodePng(s.pixels, s.w, s.h));
  }

  /** What is drawing and how much it did in the last frame. */
  get info() {
    const p = this.ui?.canvas;
    return {
      renderer: p instanceof GpuPainter ? this.window!.rendererName : "software",
      ...(p instanceof GpuPainter ? p.stats : { drawCalls: 0, quads: 0 }),
      frameMs: this.frameMs,
    };
  }

  private draw() {
    const ui = this.ui!, window = this.window!, p = ui.canvas, t0 = performance.now();
    ui.render(this.time);
    if (p instanceof GpuPainter) p.end();
    this.frameMs = performance.now() - t0; // CPU time, not counting the vsync wait
    if (p instanceof Canvas) window.present(p.pixels);
    else window.swap();
  }

  /** Runs until the window closes. Yields to the event loop, so async code keeps working. */
  async run(view: (size: Size) => Node) {
    const o = this.options;
    const font = Font.load(o.font);
    const window = (this.window = new Window(o.title ?? "Beary", o.width ?? 1024, o.height ?? 640, o.driver, o.vsync, o.resizable));
    window.setMinimumSize(o.minWidth ?? 320, o.minHeight ?? 240);
    if (o.maxWidth || o.maxHeight) window.setMaximumSize(o.maxWidth ?? 0, o.maxHeight ?? 0);
    let painter: GpuPainter | Canvas;
    try {
      painter = o.renderer === "software" ? new Canvas(1, 1) : new GpuPainter(window.sdl, window.renderer);
    } catch (e) {
      console.warn(`Beary: GPU painter unavailable, using software: ${(e as Error).message}`);
      painter = new Canvas(1, 1);
    }
    const ui = (this.ui = new UiRoot(view, font, window, o.background, painter));
    this.start = performance.now();
    let lastActive = this.start;
    this.running = true;
    const redraw = () => ui.invalidate();
    listeners.add(redraw);
    window.onExpose(() => {
      ui.resize(window.pixelWidth, window.pixelHeight, window.scale);
      this.draw();
    });
    try {
      while (this.running) {
        const events = window.poll();
        ui.resize(window.pixelWidth, window.pixelHeight, window.scale);
        for (const e of events) {
          if (e.type === "quit") this.running = false;
          else {
            if (e.type === "reset" && painter instanceof GpuPainter) painter.reset();
            ui.handle(e);
          }
        }
        const now = performance.now();
        if (events.length) lastActive = now;
        if (this.running && (ui.dirty || ui.animating)) this.draw();
        window.setCursor(ui.cursor);
        if (ui.caret) window.setTextArea(ui.caret.x, ui.caret.y, ui.caret.h);
        // Poll quickly while the user is active, slowly when idle. Vsync paces animation.
        await Bun.sleep(ui.animating ? 1 : now - lastActive < 500 ? 4 : 30);
      }
    } finally {
      listeners.delete(redraw);
      ui.dispose();
      if (painter instanceof GpuPainter) painter.dispose();
      window.close();
    }
  }

  accessibilityTree() { return this.ui?.accessibilityTree() ?? null; }

  /** The underlying window, for tests and advanced use. */
  get nativeWindow() { return this.window; }
}

/** Shorthand for new App(options).run(view). */
export const run = (view: (size: Size) => Node, options?: AppOptions) => new App(options).run(view);
