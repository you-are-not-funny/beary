import { listeners } from "./state.ts";
import { Button, ScrollView, type Node } from "./node.ts";

export interface MenuItem { label: string; action?: () => void; submenu?: MenuItem[] }
export interface OpenMenu { owner: object | null; items: MenuItem[]; x?: number; y?: number; index: number; parents: MenuItem[][] }

export let current: OpenMenu | null = null;
// The window handling an event right now, so that a menu opens in that window only.
let active: object | null = null;
export const setActive = (owner: object | null) => (active = owner);
const redraw = () => { for (const f of listeners) f(); };

/** Shows a menu above everything, at the pointer unless a position is given. */
export function openMenu(items: MenuItem[], x?: number, y?: number) {
  current = { owner: active, items, x, y, index: -1, parents: [] };
  redraw();
}
export function closeMenu() {
  if (!current) return;
  current = null;
  redraw();
}

/** Runs an item, or steps into its submenu. */
export function choose(item: MenuItem) {
  if (current && item.submenu) {
    current.parents.push(current.items);
    current.items = item.submenu;
    current.index = -1;
    redraw();
  } else {
    closeMenu();
    item.action?.();
  }
}
/** Returns to the parent menu, or closes the top one. */
export function back() {
  const parent = current?.parents.pop();
  if (!current || !parent) return closeMenu();
  current.items = parent;
  current.index = -1;
  redraw();
}
export function move(step: 1 | -1) {
  if (!current) return;
  const n = current.items.length;
  current.index = current.index < 0 ? (step > 0 ? 0 : n - 1) : (current.index + step + n) % n;
  redraw();
}

export const ITEM_HEIGHT = 32;
export const menuNode = ({ items, index }: OpenMenu, height: number): Node =>
  ScrollView({ height, padding: 4, radius: 8, bg: "#111214", shadow: { blur: 16, color: "#00000080" } },
    items.map((item, i) =>
      Button(item.submenu ? `${item.label}  ›` : item.label, {
        height: ITEM_HEIGHT, radius: 4, bg: i === index ? "#5865f2" : "#111214", hoverBg: "#5865f2", onClick: () => choose(item),
      })));
