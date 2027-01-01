# Beary UI

Desktop apps in TypeScript, drawn on the GPU. Beary runs on [Bun](https://bun.sh), uses SDL3 for windows and input, and [mgpu](https://github.com/githubSomy/mgpu) for custom shaders. No Electron, no browser, no runtime npm dependencies.

It is an experiment in how far JavaScript can go, and an early version. The numbers below include the ones where Beary loses.

## Quick start

You need Bun. Beary has been tested on Windows with one graphics card (AMD Ellesmere) and Bun 1.3.14. The DLLs in `dist/` are for Windows x64; on macOS and Linux windows are untested and you supply SDL3 yourself.

```
git clone https://github.com/YOUR-NAME/beary.git
cd beary
bun install
bun run demo       # chat app
bun run shaders    # GPU shader widgets
```

```ts
import { run, state, Col, Button, Checkbox, Progress } from "./src/index.ts";

const s = state({ n: 0, loud: false });
await run(() =>
  Col({ padding: 24, gap: 12, align: "start" },
    `Count: ${s.n}`,
    Button("Add one", () => s.n++),
    Checkbox("Loud", s.loud, (v) => (s.loud = v)),
    Progress(s.n / 10, { width: 200 })),
  { title: "Counter" });
```

## How it works

Your view is a function that returns a tree of nodes. Beary calls it again when something changes, lays the tree out and draws it.

- `state()` redraws when you assign a property, also from timers and `fetch`. It is shallow: use `s.items = [...s.items, x]`, not `push`.
- Plain variables redraw after user events. Otherwise call `app.invalidate()`.
- Children can be nodes, strings, numbers or nested arrays. `false` and `null` are skipped.
- `memo(key, deps, build)` reuses a subtree until a dependency changes.
- Give list items an `id` if they can reorder.

## Components

| Component | What it does |
| --- | --- |
| `Row`, `Col`, `Spacer` | Layout |
| `Text` | `size`, `color`, `wrap` |
| `Button` | Click or keyboard (Tab, Enter, Space) |
| `Slider`, `Radio` | `Slider(v, set)` with `v` from 0 to 1; `Radio(label, selected, select)` |
| `Checkbox`, `Progress` | Toggle and progress bar (0 to 1) |
| `TextInput` | Selection, word jumps, clipboard, IME, `multiline`, `onSubmit`, `autoFocus` |
| `ScrollView` | Wheel, draggable scrollbar, `stickToBottom` |
| `VirtualList` | Fixed-height rows; builds only the visible ones |
| `Grid` | As many equal columns as fit |
| `Image` | `Image(loadImage("a.png"), { width: 64 })`; PNG (8-bit, non-interlaced) or baseline JPEG. Load once, outside the view |
| `Shader` | A GPU-computed panel |
| `Custom` | Your own `paint` and `onEvent` |

Style properties: `width`, `height`, `minWidth`, `maxWidth`, `grow`, `padding`, `gap`, `align`, `justify`, `bg` (a color or `{ from, to }` gradient), `hoverBg`, `activeBg`, `radius`, `border`, `shadow`, `onClick`.

## Multiple windows

Create another `App` and run it without awaiting: `new App({ title: "Settings" }).run(view)`. Closing one leaves the others open. `state()` redraws all of them. With vsync, several animating windows share the frame rate.

## Accessibility

**Screen readers cannot read Beary apps yet.** `app.accessibilityTree()` returns roles, names, values and positions (use `label` to name a control), which is the groundwork for a Windows UI Automation bridge. Keyboard focus and Tab work.

## Menus

```ts
const items = [{ label: "Copy", action: copy }, { label: "Delete", action: remove }];
Button("Options", () => openMenu(items));              // dropdown
Row({ onContextMenu: () => openMenu(items) }, "Right-click me");
```

A menu closes on a choice, Escape, scrolling or a click outside. Up, Down, Enter and Escape work from the keyboard. An item with `submenu: [...]` opens its items in place; Left goes back.

Any box takes a tooltip: `Col({ tooltip: "Save" }, ...)`.

## Responsive apps

The view receives the window size.

```ts
run(({ width }) => Grid(width - 32, { minItemWidth: 200, gap: 12, padding: 16 }, cards),
  { minWidth: 400, maxWidth: 1600 });
```

| Goal | Use |
| --- | --- |
| Different layout when narrow | `width < 600 ? Col(...) : Row(...)` |
| Cards that reflow | `Grid(width, { minItemWidth: 200 }, cards)` |
| Centered content on wide screens | `Row({ justify: "center" }, Col({ grow: 1, maxWidth: 700 }, ...))` |
| Keep a Row child usable | `minWidth` |
| Limit the window | `minWidth`, `minHeight`, `maxWidth`, `maxHeight`, `resizable: false` |

## App options

`title`, `width`, `height`, the size limits above, `background`, `vsync`, `renderer: "software"` to draw on the CPU, and `driver` (`"direct3d11"`, `"direct3d12"`, `"vulkan"`, `"opengl"`). Use `new App(options).run(view)` when you need `app.quit()`, `app.invalidate()` or `app.info` (backend, draw calls, frame time).

## Shaders

```ts
const fade: ShaderFn = ({ x, w, t }) => [x.div(w), x.div(20).add(t).sin().mul(0.5).add(0.5), 0.6]; // r, g, b in 0..1
Shader({ height: 80, shader: fade, animate: true, resolution: 0.5, fps: 30 })
```

A shader is a math expression that mgpu compiles for your GPU. There are no local variables, and a program can use at most 16 stack slots (Beary throws if it needs more). Pixels are copied back to draw them, so keep animated shaders cheap with `resolution` and `fps`. Loading mgpu costs memory (see below); for simple backgrounds use a gradient.

## Performance

Shapes and text are triangles from one texture, clipped on the CPU, so a UI frame is usually one draw call.

### Memory: the same chat window in Beary and egui

One Windows PC, private memory (what Task Manager shows):

| App | Memory |
| --- | --- |
| Beary (compiled, Direct3D 11) | 46–47 MB |
| egui 0.32 (OpenGL, its default in this build) | 70 MB |
| egui 0.32 (wgpu, Direct3D 12) | 148 MB |

This is one machine and one small app. egui was not tuned for memory, and it includes screen reader support, which Beary does not have yet. Total working set, which also counts shared pages such as DLLs, is higher: 89–94 MB for the compiled Beary chat. We did not measure it for egui. Shaders load mgpu, which added 57 to 89 MB of working set in tests run from source.

The egui app is in `bench/egui-chat`:

```
cargo run --release --manifest-path bench/egui-chat/Cargo.toml
```

To try wgpu, first set `EGUI_WGPU=1` and `WGPU_BACKEND=dx12`.

### CPU frame time: a benchmark without a window

Build, layout and vertices only, no GPU submission, same PC:

| | Beary 0.14 (4 runs) | egui 0.32 (1 run) |
| --- | --- | --- |
| Typical frame (median) | 0.28–0.29 ms | 0.42 ms |
| Slow frame (p99) | about 0.6 ms (1.33 ms in one run) | 0.65 ms |
| Vertices | 9,728 | 12,532 |

This does not show that Beary is faster than egui: it is one scene and the drawing differs. On a one-core Linux machine, with an earlier Beary, the medians tied and egui's p99 was far better (0.25 ms against about 4.4 ms).

### Other measurements, same Windows PC

| Measurement | Result |
| --- | --- |
| GPU frame, CPU time to submit (0.6.1) | 0.47 ms |
| Software renderer (0.6.1) | about 9 ms |
| Nested layout, 4 / 8 / 16 levels (0.10) | 0.26 / 0.29 / 0.50 ms |

### Run them yourself

```
bun run bench             # GPU vs software
bun bench/scene.ts        # CPU cost
cargo run --release --manifest-path bench/egui/Cargo.toml
bun bench/breakdown.ts    # where vertices come from
bun bench/deep.ts         # nested layout
bun bench/memory.ts       # where memory goes, run from source
```

## Building an executable

```
bun build --compile examples/chat.ts --outfile chat.exe
```

Ship `SDL3.dll` (and `mgpu.dll` if you use shaders) with the exe, beside it or in a `dist` folder next to it. The file is large (about 100 MB in a Linux test) because it contains Bun.

## Tests

```
bun test           # headless: layout, input, text editing, PNG, shader math
bun test/e2e.ts    # opens real windows, checks SDL3 and mgpu
```

## Settings

`BEARY_FONT` is a path to a `.ttf` (default: Segoe UI, Arial or DejaVu Sans). `BEARY_SDL` and `MGPU_LIB_PATH` override the library paths.

## Not yet supported

Screen reader support, color emoji, progressive JPEG, EXIF rotation and `.otf` (CFF) fonts. Timers and async code pause while you hold a window resize drag on Windows, although the window keeps redrawing.

## License

MIT, see `LICENSE`. The bundled DLLs have their own licenses: see `THIRD_PARTY_NOTICES.md`.
