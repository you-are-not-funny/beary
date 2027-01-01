// Decodes the 128-byte SDL_Event union. Offsets follow SDL3's SDL_events.h.
export type UiEvent =
  | { type: "quit" }
  | { type: "window" }
  | { type: "reset" }
  | { type: "leave" }
  | { type: "move"; x: number; y: number }
  | { type: "down" | "up"; x: number; y: number; button: number; clicks: number }
  | { type: "wheel"; x: number; y: number; dx: number; dy: number }
  | { type: "key"; scancode: number; key: number; shift: boolean; ctrl: boolean }
  | { type: "text"; text: string }
  | { type: "compose"; text: string };

export const Scan = {
  Return: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44, Home: 74, PageUp: 75,
  Delete: 76, End: 77, PageDown: 78, Right: 79, Left: 80, Down: 81, Up: 82,
} as const;

export function decodeEvent(v: DataView, readString: (pointer: bigint) => string): UiEvent | null {
  const type = v.getUint32(0, true);
  const f = (o: number) => v.getFloat32(o, true);
  switch (type) {
    case 0x100: return { type: "quit" };
    case 0x400: return { type: "move", x: f(28), y: f(32) };
    case 0x401:
    case 0x402:
      return { type: type === 0x401 ? "down" : "up", button: v.getUint8(24), clicks: v.getUint8(26), x: f(28), y: f(32) };
    case 0x403: {
      const sign = v.getUint32(32, true) === 1 ? -1 : 1; // flipped ("natural") scrolling
      return { type: "wheel", dx: f(24) * sign, dy: f(28) * sign, x: f(36), y: f(40) };
    }
    case 0x300: {
      const mod = v.getUint16(32, true);
      return { type: "key", scancode: v.getUint32(24, true), key: v.getUint32(28, true), shift: (mod & 0x3) !== 0, ctrl: (mod & 0xcc0) !== 0 && (mod & 0x200) === 0 }; // AltGr is not a shortcut
    }
    case 0x303: {
      const p = v.getBigUint64(24, true);
      return p ? { type: "text", text: readString(p) } : null;
    }
    case 0x2000: case 0x2001: case 0x2002: return { type: "reset" }; // GPU lost its textures
    case 0x302: {
      const p = v.getBigUint64(24, true);
      return { type: "compose", text: p ? readString(p) : "" };
    }
    case 0x20d: return { type: "leave" };
    default: return type >= 0x202 && type < 0x300 ? { type: "window" } : null;
  }
}

/** Which windows get an event. Quit, and events that name no window, go to all of them. */
export function eventTargets(type: number, windowId: number, open: number[]): number[] {
  if (type === 0x100 || windowId === 0) return open;
  return open.includes(windowId) ? [windowId] : [];
}
