export const listeners = new Set<() => void>();

/** An object that redraws the app when a property is assigned, from anywhere.
 *  Shallow: assign a new array or object (s.items = [...s.items, x]) instead of mutating it. */
export function state<S extends object>(initial: S): S {
  return new Proxy(initial, {
    set(target, key, value) {
      const changed = !Object.is(Reflect.get(target, key), value);
      const ok = Reflect.set(target, key, value);
      if (changed) for (const redraw of listeners) redraw();
      return ok;
    },
  });
}
