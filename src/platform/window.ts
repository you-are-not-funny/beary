import { dlopen, FFIType as T, ptr, CString, read, toArrayBuffer, JSCallback, type Pointer } from "bun:ffi";
import { nativeLib } from "./paths.ts";
import { eventTargets, decodeEvent, type UiEvent } from "./events.ts";

export type SdlLib = ReturnType<typeof loadSdl>;

function loadSdl() {
  return dlopen(nativeLib("SDL3", "BEARY_SDL"), {
    SDL_Init: { args: [T.u32], returns: T.bool },
    SDL_Quit: { args: [], returns: T.void },
    SDL_GetError: { args: [], returns: T.cstring },
    SDL_CreateWindow: { args: [T.ptr, T.i32, T.i32, T.u64], returns: T.ptr },
    SDL_DestroyWindow: { args: [T.ptr], returns: T.void },
    SDL_SetWindowSize: { args: [T.ptr, T.i32, T.i32], returns: T.bool },
    SDL_SetWindowMinimumSize: { args: [T.ptr, T.i32, T.i32], returns: T.bool },
    SDL_SetWindowMaximumSize: { args: [T.ptr, T.i32, T.i32], returns: T.bool },
    SDL_GetWindowSize: { args: [T.ptr, T.ptr, T.ptr], returns: T.bool },
    SDL_GetWindowSizeInPixels: { args: [T.ptr, T.ptr, T.ptr], returns: T.bool },
    SDL_GetWindowDisplayScale: { args: [T.ptr], returns: T.f32 },
    SDL_CreateRenderer: { args: [T.ptr, T.ptr], returns: T.ptr },
    SDL_DestroyRenderer: { args: [T.ptr], returns: T.void },
    SDL_CreateTexture: { args: [T.ptr, T.u32, T.i32, T.i32, T.i32], returns: T.ptr },
    SDL_DestroyTexture: { args: [T.ptr], returns: T.void },
    SDL_UpdateTexture: { args: [T.ptr, T.ptr, T.ptr, T.i32], returns: T.bool },
    SDL_RenderTexture: { args: [T.ptr, T.ptr, T.ptr, T.ptr], returns: T.bool },
    SDL_RenderPresent: { args: [T.ptr], returns: T.bool },
    SDL_GetWindowID: { args: [T.ptr], returns: T.u32 },
    SDL_GetMouseFocus: { args: [], returns: T.ptr },
    SDL_PollEvent: { args: [T.ptr], returns: T.bool },
    SDL_AddEventWatch: { args: [T.ptr, T.ptr], returns: T.bool },
    SDL_RemoveEventWatch: { args: [T.ptr, T.ptr], returns: T.void },
    SDL_PushEvent: { args: [T.ptr], returns: T.bool },
    SDL_StartTextInput: { args: [T.ptr], returns: T.bool },
    SDL_SetTextInputArea: { args: [T.ptr, T.ptr, T.i32], returns: T.bool },
    SDL_CreateSystemCursor: { args: [T.i32], returns: T.ptr },
    SDL_SetCursor: { args: [T.ptr], returns: T.bool },
    SDL_GetClipboardText: { args: [], returns: T.ptr },
    SDL_SetClipboardText: { args: [T.ptr], returns: T.bool },
    SDL_free: { args: [T.ptr], returns: T.void },
    SDL_SetHint: { args: [T.ptr, T.ptr], returns: T.bool },
    SDL_GetRendererName: { args: [T.ptr], returns: T.cstring },
    SDL_SetRenderVSync: { args: [T.ptr, T.i32], returns: T.bool },
    SDL_SetRenderDrawColor: { args: [T.ptr, T.u8, T.u8, T.u8, T.u8], returns: T.bool },
    SDL_RenderClear: { args: [T.ptr], returns: T.bool },
    SDL_RenderGeometry: { args: [T.ptr, T.ptr, T.ptr, T.i32, T.ptr, T.i32], returns: T.bool },
    SDL_SetTextureBlendMode: { args: [T.ptr, T.u32], returns: T.bool },
    SDL_SetTextureScaleMode: { args: [T.ptr, T.i32], returns: T.bool },
    SDL_SetRenderClipRect: { args: [T.ptr, T.ptr], returns: T.bool },
    SDL_RenderReadPixels: { args: [T.ptr, T.ptr], returns: T.ptr },
    SDL_ConvertSurface: { args: [T.ptr, T.u32], returns: T.ptr },
    SDL_DestroySurface: { args: [T.ptr], returns: T.void },
  }).symbols;
}

export type Cursor = "default" | "text" | "pointer";
const CURSOR_ID: Record<Cursor, number> = { default: 0, text: 1, pointer: 11 };
const cstr = (s: string) => new TextEncoder().encode(s + "\0");

export class Window {
  readonly sdl = loadSdl();
  private win: Pointer;
  readonly renderer: Pointer;
  private tex: Pointer | null = null;
  private event = new Uint8Array(128);
  private view = new DataView(this.event.buffer);
  private out = new Int32Array(2);
  private area = new Int32Array(4);
  private cursors = new Map<Cursor, Pointer | null>();
  private cursor: Cursor = "default";
  private closed = false;
  // SDL has one event queue for all windows, so events are sorted into each window's inbox.
  private static open = new Map<number, Window>();
  private inbox: UiEvent[] = [];
  id = 0;
  /** Framebuffer size in physical pixels. */
  pixelWidth = 0;
  pixelHeight = 0;
  /** Physical pixels per layout unit (display scaling). */
  scale = 1;
  private pointerRatio = 1;

  private watcher: JSCallback | null = null;
  private vsync = true;

  private setVsync(on: boolean) {
    this.sdl.SDL_SetRenderVSync(this.renderer, on ? 1 : 0); // unsupported drivers just ignore this
  }
  private exposing = false;

  private removeWatcher() {
    if (!this.watcher) return;
    this.sdl.SDL_RemoveEventWatch(this.watcher.ptr, null);
    this.watcher.close();
    this.watcher = null;
  }

  /** Calls draw as soon as SDL reports the window needs repainting. While Windows resizes a
   *  window, PollEvent does not return, so this is the only chance to draw. */
  onExpose(draw: () => void) {
    this.removeWatcher();
    this.watcher = new JSCallback((_: Pointer, event: Pointer) => {
      // SDL_EVENT_WINDOW_EXPOSED. Drawing can itself raise events, so never nest.
      const target = read.u32(event, 16);
      if (read.u32(event, 0) !== 0x204 || (target && target !== this.id) || this.exposing) return true;
      this.exposing = true;
      try {
        this.measure();
        // Waiting for vsync here makes frames lag behind the window edge.
        this.setVsync(false);
        draw();
      } catch (e) {
        console.error(e); // must not unwind into native code
      } finally {
        this.setVsync(this.vsync);
        this.exposing = false;
      }
      return true;
    }, { args: [T.ptr, T.ptr], returns: T.bool });
    this.sdl.SDL_AddEventWatch(this.watcher.ptr, null);
  }

  constructor(title: string, width: number, height: number, driver?: string, vsync = true, resizable = true) {
    const s = this.sdl;
    if (driver) s.SDL_SetHint(ptr(cstr("SDL_RENDER_DRIVER")), ptr(cstr(driver)));
    // Beary draws the composition text itself; the OS still shows the candidate list.
    s.SDL_SetHint(ptr(cstr("SDL_IME_IMPLEMENTED_UI")), ptr(cstr("composition")));
    if (!s.SDL_Init(0x20)) throw new Error(`SDL_Init failed: ${s.SDL_GetError()}`);
    // resizable | high pixel density
    const win = s.SDL_CreateWindow(ptr(cstr(title)), width, height, (resizable ? 0x20n : 0n) | 0x2000n);
    if (!win) throw new Error(`SDL_CreateWindow failed: ${s.SDL_GetError()}`);
    this.win = win as Pointer;
    let ren = s.SDL_CreateRenderer(win, null);
    if (!ren && !driver) {
      // The preferred backend failed to start; try the remaining ones explicitly.
      s.SDL_SetHint(ptr(cstr("SDL_RENDER_DRIVER")), ptr(cstr("direct3d12,vulkan,opengl,software")));
      ren = s.SDL_CreateRenderer(win, null);
    }
    if (!ren) throw new Error(`SDL_CreateRenderer failed: ${s.SDL_GetError()}`);
    this.renderer = ren as Pointer;
    this.vsync = vsync;
    this.setVsync(vsync);
    this.measure();
    // Where window units are physical pixels (Windows), grow the window to match the display scale.
    if (this.scale > 1 && this.pointerRatio === 1) {
      s.SDL_SetWindowSize(win, Math.round(width * this.scale), Math.round(height * this.scale));
      this.measure();
    }
    s.SDL_StartTextInput(win);
    this.id = s.SDL_GetWindowID(win);
    Window.open.set(this.id, this);
  }

  /** Smallest size the user can resize to, in layout units. */
  setMinimumSize(width: number, height: number) {
    const k = this.scale / this.pointerRatio;
    this.sdl.SDL_SetWindowMinimumSize(this.win, Math.round(width * k), Math.round(height * k));
  }

  /** Largest size in layout units; 0 leaves that side unlimited. */
  setMaximumSize(width: number, height: number) {
    const k = this.scale / this.pointerRatio;
    this.sdl.SDL_SetWindowMaximumSize(this.win, Math.round(width * k), Math.round(height * k));
  }

  private measure() {
    const s = this.sdl, o = this.out, second = o.subarray(1);
    s.SDL_GetWindowSizeInPixels(this.win, ptr(o), ptr(second));
    const w = Math.max(1, o[0]!), h = Math.max(1, o[1]!);
    s.SDL_GetWindowSize(this.win, ptr(o), ptr(second));
    this.pointerRatio = o[0]! > 0 ? w / o[0]! : 1;
    this.scale = s.SDL_GetWindowDisplayScale(this.win) || 1;
    if (w === this.pixelWidth && h === this.pixelHeight && this.tex) return;
    this.pixelWidth = w;
    this.pixelHeight = h;
    if (this.tex) s.SDL_DestroyTexture(this.tex);
    // ARGB8888, streaming
    this.tex = s.SDL_CreateTexture(this.renderer, 0x16362004, 1, w, h) as Pointer | null;
  }

  /** Drains the event queue without blocking. Pointer positions are returned in layout units. */
  poll(): UiEvent[] {
    const read = (p: bigint) => String(new CString(Number(p) as Pointer));
    while (this.sdl.SDL_PollEvent(ptr(this.event))) {
      const decoded = decodeEvent(this.view, read);
      const type = this.view.getUint32(0, true);
      // Closing one of several windows sends only "close requested", not "quit".
      const e: UiEvent | null = type === 0x210 ? { type: "quit" } : decoded;
      if (!e) continue;
      for (const id of eventTargets(type, this.view.getUint32(16, true), [...Window.open.keys()])) Window.open.get(id)!.receive({ ...e });
    }
    return this.inbox.splice(0);
  }

  private receive(e: UiEvent) {
    if (e.type === "window") this.measure();
    if ("x" in e) {
      const k = this.pointerRatio / this.scale;
      e.x *= k;
      e.y *= k;
    }
    this.inbox.push(e);
  }

  /** Injects a raw 128-byte SDL event (used by the end-to-end tests). */
  push(raw: Uint8Array): boolean {
    return this.sdl.SDL_PushEvent(ptr(raw));
  }

  present(pixels: Uint32Array) {
    if (!this.tex) return;
    this.sdl.SDL_UpdateTexture(this.tex, null, ptr(pixels), this.pixelWidth * 4);
    this.sdl.SDL_RenderTexture(this.renderer, this.tex, null, null);
    this.sdl.SDL_RenderPresent(this.renderer);
  }

  get rendererName(): string {
    return String(this.sdl.SDL_GetRendererName(this.renderer));
  }

  /** Shows what was drawn through the renderer. */
  swap() {
    this.sdl.SDL_RenderPresent(this.renderer);
  }

  /** Copies the current frame back from the GPU (call before swap). */
  readPixels(): { pixels: Uint32Array; w: number; h: number } | null {
    const s = this.sdl, shot = s.SDL_RenderReadPixels(this.renderer, null);
    if (!shot) return null;
    const surface = s.SDL_ConvertSurface(shot, 0x16362004);
    s.SDL_DestroySurface(shot);
    if (!surface) return null;
    // SDL_Surface: flags, format, w, h, pitch, (padding), pixels
    const w = read.i32(surface, 8), h = read.i32(surface, 12), pitch = read.i32(surface, 16);
    const bytes = toArrayBuffer(read.ptr(surface, 24) as Pointer, 0, pitch * h);
    const pixels = new Uint32Array(w * h);
    if (pitch === w * 4) pixels.set(new Uint32Array(bytes, 0, w * h));
    else for (let y = 0; y < h; y++) pixels.set(new Uint32Array(bytes, y * pitch, w), y * w);
    s.SDL_DestroySurface(surface);
    return { pixels, w, h };
  }

  /** Tells the IME where the caret is, in framebuffer pixels. */
  setTextArea(x: number, y: number, h: number) {
    const k = this.pointerRatio;
    this.area.set([x / k, y / k, 1, h / k]);
    this.sdl.SDL_SetTextInputArea(this.win, ptr(this.area), 0);
  }

  setCursor(c: Cursor) {
    if (c === this.cursor) return;
    this.cursor = c;
    if (!this.cursors.has(c)) this.cursors.set(c, this.sdl.SDL_CreateSystemCursor(CURSOR_ID[c]) as Pointer | null);
    const handle = this.cursors.get(c);
    // The cursor is global: only the window under the mouse may set it.
    const mine = Window.open.size < 2 || this.sdl.SDL_GetMouseFocus() === this.win;
    if (handle && mine) this.sdl.SDL_SetCursor(handle);
  }

  readClipboard(): string {
    const p = this.sdl.SDL_GetClipboardText();
    if (!p) return "";
    const text = String(new CString(p));
    this.sdl.SDL_free(p);
    return text;
  }

  writeClipboard(text: string) {
    this.sdl.SDL_SetClipboardText(ptr(cstr(text)));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.removeWatcher();
    if (this.tex) this.sdl.SDL_DestroyTexture(this.tex);
    this.sdl.SDL_DestroyRenderer(this.renderer);
    this.sdl.SDL_DestroyWindow(this.win);
    Window.open.delete(this.id);
    if (!Window.open.size) this.sdl.SDL_Quit(); // SDL stays up while another window is open
  }
}
