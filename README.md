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
| `Checkbox`, `Progress` | Toggle and progress bar (0 to 1) |
| `TextInput` | Selection, word jumps, clipboard, IME, `multiline`, `onSubmit`, `autoFocus` |
| `ScrollView` | Wheel, draggable scrollbar, `stickToBottom` |
| `VirtualList` | Fixed-height rows; builds only the visible ones |
| `Grid` | As many equal columns as fit |
| `Image` | `Image(loadImage("a.png"), { width: 64 })`; 8-bit, non-interlaced PNG. Load once, outside the view |
| `Shader` | A GPU-computed panel |
| `Custom` | Your own `paint` and `onEvent` |

Style properties: `width`, `height`, `minWidth`, `maxWidth`, `grow`, `padding`, `gap`, `align`, `justify`, `bg` (a color or `{ from, to }` gradient), `hoverBg`, `activeBg`, `radius`, `border`, `shadow`, `onClick`.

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

### Compared with egui (Rust)

The same scene on one Windows PC, CPU work only (build, layout, vertices), no GPU submission:

| | Beary 0.9 | egui 0.32 (with Beary 0.10) |
| --- | --- | --- |
| Typical frame (median) | 0.28 ms | 0.43 ms |
| Slow frame (p99) | 0.74 ms | 0.69 ms |
| Memory | 140 MB | 10 MB |
| Vertices | 9,728 | 12,532 |

**egui uses far less memory.** Beary's typical frame was shorter in this scene, but this does not show that Beary is faster than egui: it is one scene, the drawing differs, and results vary between runs (Beary's p99 ranged from 0.57 to 1.30 ms). On a one-core Linux machine the medians tied and egui's p99 was far better (0.25 ms against about 4.4 ms).

### On the same Windows PC

| Measurement | Result |
| --- | --- |
| Chat demo memory, no shaders (0.9) | about 108 MB, of which Bun alone is 50 MB |
| GPU frame, CPU time to submit (0.6.1) | 0.47 ms |
| Software renderer (0.6.1) | about 9 ms |
| Nested layout, 4 / 8 / 16 levels (0.10) | 0.26 / 0.29 / 0.50 ms |

Loading mgpu for shaders added 57 to 89 MB in different runs.

### Run them yourself

```
bun run bench             # GPU vs software
bun bench/scene.ts        # CPU cost
cargo run --release --manifest-path bench/egui/Cargo.toml
bun bench/breakdown.ts    # where vertices come from
bun bench/deep.ts         # nested layout
bun bench/memory.ts       # where memory goes
```

## Building an executable

```
bun build --compile examples/chat.ts --outfile chat.exe
```

Put `SDL3.dll` (and `mgpu.dll` if you use shaders) next to the exe. This has not been tested on Windows yet. Compiling is for shipping, not for saving memory: on Linux the compiled benchmark used about the same (115 MB against 118 MB) and the file was 101 MB.

## Tests

```
bun test           # headless: layout, input, text editing, PNG, shader math
bun test/e2e.ts    # opens real windows, checks SDL3 and mgpu
```

## Settings

`BEARY_FONT` is a path to a `.ttf` (default: Segoe UI, Arial or DejaVu Sans). `BEARY_SDL` and `MGPU_LIB_PATH` override the library paths.

## Not yet supported

Menus, multiple windows, accessibility, color emoji, JPEG and `.otf` (CFF) fonts. Timers and async code pause while you hold a window resize drag on Windows, although the window keeps redrawing.

## License

MIT, see `LICENSE`. The bundled DLLs have their own licenses: see `THIRD_PARTY_NOTICES.md`.
