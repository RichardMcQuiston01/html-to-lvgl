# Editor

[Back to README](./README.md)

| [Purpose and Non-Goals](#purpose-and-non-goals) | [Data Model](#data-model) | [Architecture](#architecture) | [Preview Engine](#preview-engine) | [Version 1 Scope](#version-1-scope) | [API Surface](#api-surface) | [Risks and Build Plan](#risks-and-build-plan) |

This is a design document. The editor is not built. The pieces under it (registry export, IR export and import, `--from-ir`) are built and tested. The preview API is in progress and is marked "planned" below. See [ROADMAP.md](./ROADMAP.md) Phase 11 and [COMPONENTS.md](./COMPONENTS.md) "Editor Constraints".

Status words used here: **exists** means the code is on the base branch and was read for this document. **planned** means another lane is building it. **gap** means nothing covers it yet. **unverified** means it was not checked, and the text says what would check it.

## Purpose and Non-Goals

The editor tweaks a converted screen visually and writes the result back as a sidecar or as IR. A user converts a page, opens it, nudges sizes and colors, fixes a label, removes a widget, and exports XML, C, C++ or MicroPython through the existing emitters.

| It is | It is not |
|---|---|
| A visual tweaker for one converted screen at device size | A general design tool, or a Figma clone |
| A property panel driven by the registry's `props` and `slots` | An HTML, CSS, React or Vue editor |
| A writer of `<page>.lvgl.json` or IR JSON | A parser of generated XML (COMPONENTS.md rule 4) |
| A front end for the existing emitters | A new emitter, or a new component authoring tool |
| Single user, local files | Multi-user, cloud, or accounts |

[Back to Top](#editor)

## Data Model

There are three artifacts.

| Artifact | File | Made by | Read by |
|---|---|---|---|
| Source | `page.html`, React, Vue | The user | `html2lvgl` (needs Chromium) |
| IR | `<page>.ir.json` (`--export-ir`) | `exportIr()` in `src/ir.mjs` | `importIr()`, `--from-ir`, the editor |
| Sidecar | `<page>.lvgl.json` | The user or the editor | `applySidecar()` in `src/overrides.mjs` |

### What the IR is

The IR is the post-convert `view` tree (`{ tag, attrs, meta?, children }`) plus `name`, `screenMode`, `subjects`, `timelines` and `assets`. `src/ir.mjs` explains why this stage and not the extraction tree: the extraction tree depends on Chromium measurements, and the `view` is exactly what every emitter reads. The schema is `tests/golden-editor/ir.schema.json`. Attribute values are plain LVGL attribute names and values. `attrs.name` is unique per page, enforced by `validateIr()`.

### What the sidecar can express

From `src/overrides.mjs`:

| Edit | Sidecar | IR |
|---|---|---|
| Set, change or add an attribute on a named node | Yes (`attrs`) | Yes |
| Remove an attribute | Yes (`null`) | Yes |
| Remove a node and its subtree | Yes (`remove: true`) | Yes |
| Change the `name` attribute | No (`name` cannot be overridden) | Yes |
| Add a node | Yes (`structure`, an `add` operation; sidecar version 2) | Yes |
| Move or reorder a node, or change its parent | Yes (`structure`, a `move` operation; sidecar version 2) | Yes |
| Change a node's `tag` | No | Yes |
| Edit `meta` (component, behavior) | No | Yes |
| Edit subjects, timelines, assets | No | Yes |
| Target a node with no `name` (tabview parts, behavior tags) | No | Yes, by path |

The sidecar is applied to the same `view` tree the IR holds, after `convert()` and before `componentize()`. So a sidecar edit and an IR edit of an attribute produce the same emitted output. The sidecar is the smaller language. Version 2 grew it by two operations, add and move, which is what lets the editor change a page's structure without leaving the HTML as the source of truth (see below). Renaming, changing a tag, `meta`, subjects, timelines and assets are still IR-only, and the editor does not offer them.

### Which one the editor edits

Both, with one rule each.

- **Write the sidecar, for everything the sidecar can say.** Attribute edits, removals, and (version 2) added widgets and moves go to `<page>.lvgl.json`. The user's HTML stays the source of truth, and the edits are replayed on every conversion.
- **IR only for what the sidecar cannot say.** Renaming a node, changing a tag, or editing behavior would need the IR as the new source of truth, with no merge against a fresh conversion (see below). The editor does not offer those edits. This replaces the earlier plan to switch a page to IR on its first structural edit: adding and moving turned out to fit the sidecar, which keeps edits alive across conversions.

### What survives a re-conversion of the source

Re-conversion runs the browser, then `convert()`, then the sidecar. The old IR file is not read.

| Edit | Survives? | Why |
|---|---|---|
| Sidecar entry for a name from `data-lv-name` or `id` | Yes | The author chose the name, so it is stable. |
| Sidecar entry for a class-derived name with a suffix (`card_2`) | Only by luck | The suffix shifts when siblings are added, removed or reordered, so the override can land on a different widget. `src/overrides.mjs` says this in its header. |
| Sidecar entry whose target no longer exists | No | `applyOverrides()` skips it and adds an `OVERRIDE_TARGET_UNKNOWN` diagnostic with the closest names. |
| A structure operation (add, move) whose widget or parent still exists | Yes, in effect | Operations are by name, so they replay on every conversion. An added widget is the editor's own and always comes back. |
| A move's place when siblings are added or removed in the HTML | Position can shift | A move records an index among the parent's children, so a new sibling in the HTML can shift where the widget lands by one. The name of the widget and of its new parent are what count; put `data-lv-name` on them. |
| A structure operation whose widget or parent no longer exists, or that would now break a rule (a cycle, a widget that cannot hold children, a taken name) | No | That one operation is skipped and `OVERRIDE_STRUCTURE_INVALID` says why; the rest still apply. |
| Any edit made to an exported IR file | No | A fresh conversion produces a new view. Nothing diffs or merges it with the old IR. |
| A renamed node in the IR | Breaks sidecars | The sidecar keys by `name`; after a rename every entry for the old name is `OVERRIDE_TARGET_UNKNOWN`. |

The rule the editor must follow:

1. **Never rename a node** (`name` is read-only in the property panel). Rename in the source with `data-lv-name`.
2. **Warn before writing a sidecar entry for an unstable name.** A name is stable only if the source has `data-lv-name` or `id`. The IR does not record where a name came from (`name` is just a string; **gap**, see the API table). Until it does, the editor can only guess from the suffix pattern `_<digits>`, and says so.
3. **Do not write `data-lv-name` back to the source** (no HTML round-trip). Show the exact attribute to add and the node it belongs to, and let the user add it.
4. **Structure operations are checked as they are made.** The editor applies them with the converter's own function (`src/overrides-structure.mjs`, imported, not copied), shows any operation the converter would skip as a warning at once, and never writes a move that its own plan refused.

[Back to Top](#editor)

## Architecture

```
 Browser SPA (Vite, TypeScript, Tailwind)
   tree panel | canvas (PNG + overlay) | property panel | palette
          |  JSON over HTTP, loopback only
          v
 Local server (Node, the preview API; no database)
   GET /registry   POST /render   POST /ir/validate        (planned)
   file read/write: <page>.ir.json, <page>.lvgl.json        (gap)
          |                          |
          v                          v
 Renderer interface            src/ir.mjs, src/overrides.mjs,
   RenderProgramRenderer         src/registry-export.mjs
   (spike/render/main.c)         (importIr, emitFromIr, applySidecar,
   WasmRenderer (later)           exportRegistry)
          |
          v
 Files on disk: page.html, page.ir.json, page.lvgl.json, generated XML/C/C++/Py
```

Parts:

| Part | Choice | Reason |
|---|---|---|
| SPA | TypeScript, Vite, TailwindCSS where it fits, Google TypeScript Style Guide | Project preferences. |
| Server | Node, `node:http`, JSON APIs, camelCase fields, descriptive error messages | `src/preview.mjs` already uses `node:http` with no dependency. |
| Persistence | Plain files. **No database, no Prisma in v1.** | Every artifact is already a file (IR, sidecar, source). A database would be a second copy that can disagree with the files the CLI reads. |
| Palette | `registry.json` from `--export-registry` (`src/registry-export.mjs`) | Same `props` and `slots` the converter uses. |
| Preview | The `Renderer` interface (below) | Lets the render program be replaced. |

If persistence ever appears (for example, a project list or saved layouts shared across machines), use Prisma, UUID primary keys and singular table names. None of that is needed for v1.

The server binds to `127.0.0.1` only, as `src/preview.mjs` does, because it serves generated files with no auth.

[Back to Top](#editor)

## Preview Engine

Decision, already made: the first version previews with the LVGL render program, behind a `Renderer` interface. A WebAssembly build was a time-boxed spike afterwards; it ran as milestone M5 and passed (see [Spike result (M5)](#spike-result-m5)).

### What exists

`src/preview.mjs` runs `execFile(renderBin, [xmlPath, bmpPath, ...fontArgs, ...componentPaths])` with a 30 second timeout and serves `/lvgl.bmp`, `/state` and `/events` (server-sent events). The default binary is `spike/build/render`, built from `spike/render/` with CMake; `html2lvgl --build-render` builds the same sources into a per-user cache for npm installs (FEATURES.md, Render program).

Facts read from `spike/render/main.c` and `spike/render/lv_conf.h`:

- The display size defaults to 320x240 and `--size=WxH` sets it (1 to 4096 in each dimension), so the editor's device-size canvas works. The framebuffer is allocated for the requested size.
- `--boxes=<file.json>` writes the final rectangle (after layout) of every named widget on the active screen, in tree order, with its depth and whether it is hidden. Verified on the dashboard golden: LVGL names every widget the IR names, with the same names, and the coordinates are stable after the last frame. It also names the component's own root wrapper (`dashboard_#`), which is not an IR node, so the render API drops names the IR does not contain.
- It loads XML with the XML runtime (`LV_USE_XML 1`), registers `montserrat_10` through `_32` built in, takes `--font=<name>=<path.bin>`, and loads component XML files from its arguments.
- It supports `--click=<widget-name>` and finds widgets by name (`find_by_name`).
- It writes one BMP, and prints nothing about widget positions.
- Each render is a new process.

### What planned means for the API

Lane C is building the render API on `feature/phase11-preview`. At the time of writing that branch was not on `origin`, and `src/render-api.mjs` did not exist, so this is the brief, not the code (**planned**, re-check before building the client):

| Planned endpoint | Job |
|---|---|
| `POST /render` | Body: an IR. Returns a PNG. |
| `GET /registry` | The registry export. |
| `POST /ir/validate` | `validateIr()` result: `{ ok, errors }`. |

The renderer sits behind a `Renderer` interface so a WebAssembly renderer can plug in. The exact method names and the error shape are **unverified** until `src/render-api.mjs` exists; the editor client should wrap them in one module so a change touches one file.

### Comparison

| Topic | Render program (v1) | LVGL WebAssembly (spike) |
|---|---|---|
| Latency per edit | A process start, XML load, font load, a few frames, then a BMP write and a PNG encode. **Unmeasured.** Measure with a 30-node page and 100 repeated renders. | No process start; one module instance can stay alive. Likely lower. **Unverified**, the spike measures it. |
| Static-site deployment | No. Needs a local Node server and a native binary. | Yes in principle: static `.wasm` and `.js`. **Unverified** until a build runs. |
| Fidelity to device | It is the same LVGL v9.4 code CI already renders for the goldens (see the fidelity score in watch mode). | Same LVGL source, but a different build target, compiler and config. Pixel parity is a hypothesis. |
| Build and maintenance | Exists. One CMake target. | A second toolchain (Emscripten), a second `lv_conf.h`, a second CI job. The LVGL docs (`docs/src/details/integration/pc/browser.rst` in the LVGL tree used here) name Emscripten and the `lv_web_emscripten` project as the route; that is a pointer, not a test. |
| Fonts and assets | Fonts are `.bin` files passed by path; images go through `LV_USE_FS_POSIX`. | There is no POSIX file system in a browser by default. Fonts and images would need Emscripten's virtual file system or memory loading. **Unverified**: confirm the XML runtime can load a font `.bin` and an image from memory. |
| XML runtime in the build | Yes, `LV_USE_XML 1` in `spike/render/lv_conf.h`. | **Unverified.** The XML runtime is plain C in LVGL v9.4, so it should compile, but nothing here has built it. A spike step compiles it and loads a golden page. |
| Offline use | Yes, once installed. | Yes, once the bundle is cached. |
| Security | Spawns a native process on user-supplied XML. Mitigated by loopback binding and a timeout. | Runs in the browser sandbox. Better isolation, but the server still writes files. |
| Hit-testing data | Not available today (see API Surface). | Direct access to `lv_obj_get_coords` is possible in principle. **Unverified.** |

### Recommendation

Ship v1 on the render program. It exists, it matches CI, and the editor can be built and tested before the spike finishes. Define the `Renderer` interface first so the client never knows which engine drew the pixels.

Run a WebAssembly spike afterwards, with a fixed time box (suggest two days), and stop it on these criteria:

| Criterion | Pass when |
|---|---|
| Fidelity | Pixel match against the render program on N golden pages (suggest N = all pages in `tests/golden-editor` and `tests/golden`). Pass = identical pixels, or a fidelity score (`scripts/fidelity.mjs`) at least as good as the render program's score against the web reference. |
| Frame time | A re-render after a one-attribute edit is under 100 ms on a mid-range laptop. (A target to adjust after the render program is measured.) |
| Bundle size | `.wasm` plus glue under 3 MB gzipped. (A budget to adjust after a first build.) |
| Assets | One custom font `.bin` and one PNG load from memory or the virtual file system. |
| XML runtime | The page XML plus a component XML load and render. |

If any criterion fails, record why and keep the render program. If all pass, add a `WasmRenderer` and keep the render program as the reference for the fidelity test.

[Back to Top](#editor)

### Spike result (M5)

**Pass, on every criterion.** LVGL v9.4.0 builds for WebAssembly with Emscripten 7.0.1 from the same sources and the same `lv_conf.h` as the render program (plus two options, below), and the XML runtime compiles and runs unchanged. Code, scripts and notes are in [spike/wasm/](spike/wasm/README.md); CI runs them.

| Criterion | Result |
|---|---|
| Fidelity | **Pixel-identical on 36 of 36 pages**, both for the unchanged `main.c` run under Node (`compare.mjs`) and for the in-process API (`bench.mjs`): `tests/golden/*.xml`, the componentized React and Vue goldens with their components, and the multi-screen goldens including the click. Three more sizes (480x320, back to 320x240, 200x400) match the native `--size` output on two pages. Widget boxes equal the native `--boxes` output. |
| Frame time | A re-render of a 52-widget page after a one-attribute edit takes **a median of about 2.5 ms** (p95 under 4 ms, 100 renders) in one live instance, in Node and in Chromium alike. Limit: 100 ms. The measurement is on a cloud container, not a mid-range laptop, and is the render call alone; it leaves out whatever the editor adds (building the XML, drawing the canvas). The bare native process takes 5 to 10 ms per render, but the preview API's whole request (process start, BMP, PNG, HTTP) was **not** measured, so this does not say how much faster the editor would feel. |
| Bundle size | `.wasm` 1,147,473 bytes plus 11,909 bytes of glue: **about 450 KB gzipped**, against a 3 MB budget. |
| Assets | A font `.bin` (`lv_font_conv` output) loads from memory and the page uses it; a PNG loads from memory and is drawn, pixel-exact. Both need an option the render program does not turn on: `LV_USE_FS_MEMFS` for the font buffer and `LV_USE_LODEPNG` for the PNG. |
| XML runtime | A page plus component XML registered from memory render. |

What the build found that the editor would have to live with (details in [spike/wasm/README.md](spike/wasm/README.md#what-the-build-found)):

- LVGL 9.4.0 cannot `lv_deinit()` and `lv_init()` again (a stale static widget registry makes the second `lv_init()` loop forever), so one instance initialises LVGL once and cleans up per render. It does not leak: the heap is the same after 100 renders.
- A font or image, once registered, cannot be replaced in that instance. Components can.
- An LVGL assertion failure aborts the module, so the host must be ready to create a new instance.

**Decision.** Add a `WasmRenderer` behind the `Renderer` interface and keep the render program, which stays the reference for the fidelity test (`compare.mjs` is that test) and the engine for `--watch` and the CLI. **Done** (see [Running the editor](#running-the-editor)): the editor runs the converter's own IR, sidecar and XML code in the page and draws with LVGL in WebAssembly, with the preview API as the fallback. The editor can then run from static files for viewing and rendering (the sidecar save still needs the preview API).

**What the whole editor measured, once it was built** (Chromium, 30 edits of one attribute through the properties panel, from pressing Enter to the new picture and widget boxes showing; the editor waits 120 ms after the last edit before rendering, in both cases; production builds of the editor, two runs per engine):

| Engine | Median | Range |
|---|---|---|
| Preview API, native render program | 143 to 158 ms | 140 to 178 ms |
| WebAssembly in the page | 143 ms (both runs) | 132 to 162 ms |

There is **no measurable difference** between the engines in the editor: the 2.5 ms render is a small part of what an edit costs, next to the 120 ms wait, the browser's own work and the picture decode, and the two engines land within run-to-run noise of each other. The reasons to prefer WebAssembly are the ones in the comparison table (no native binary, no server process for rendering, static deployment), not speed. The in-page converter also adds 138 KB to the editor's JavaScript (43 KB gzipped: 274 KB before, 412 KB after; 84 KB gzipped before, 128 KB after), and the `.wasm` is a separate 455 KB gzipped download that starts on first use.

*A correction.* This section first said the WebAssembly engine was about 15 ms faster (165 ms against 180 ms) and gave the bundle sizes as 489 KB and 622 KB. Those numbers came from React *development* builds, which a shell that exports `NODE_ENV=development` makes `vite build` produce without saying so. The build now forces a production build, and `scripts/check-static.mjs` fails on a development bundle.

**Custom fonts** (added after the spike). Neither engine could show one before: the render API's `fonts` option was for in-process callers only and the CLI never set it. Now `html2lvgl --preview-api --fonts <dir>` takes a directory of converted fonts (`<key>.bin`, the `fonts/` folder a `--font-map` conversion writes; the key is the name the page's XML uses, such as `liberation_sans_700_28`). The preview API's render program is given every font in it, read again on each render, so a font converted while the editor is open is used on the next render. `GET /fonts` lists them (key and size, never a server path) and `GET /fonts/<key>` serves one, so the in-page renderer can load the same fonts. The editor fetches them when it starts and whenever a page is opened, and stages them in the WebAssembly instance.

Two limits come from LVGL. A font that is registered cannot be replaced, so when a font's bytes change (or one is removed) the editor starts a fresh WebAssembly instance and loads everything again (a new instance took about 4 ms in Node; not measured in a browser; an unchanged set of fonts costs nothing). And a font the page names but the directory lacks is drawn in LVGL's default font, as in the render program, with LVGL's own log line (the WebAssembly renderer's editor also lists the missing names in Diagnostics, and fonts can be opened in the page; see [Hosting the editor as a static site](#hosting-the-editor-as-a-static-site)). The directory is read-only to the server (no uploads), only regular `<key>.bin` files up to 16 MB are listed, and links are skipped. The browser test converts a TrueType font with `lv_font_conv`, opens a page that uses it, and checks that the editor's picture is pixel-identical to the native render program's on both engines.

[Back to Top](#editor)

## Version 1 Scope

### What it can do

| Capability | Built on | Status |
|---|---|---|
| Open a page's IR | `importIr()`, `--export-ir`, `validateIr()` in `src/ir.mjs` | exists |
| Show the live render at device size | `POST /render`, render program with a size argument | planned (API), gap (size) |
| Component palette from the registry | `--export-registry`, `tests/golden-editor/registry.json` | exists (read-only list; see limits) |
| Select a node in the tree panel | The IR tree, `attrs.name` | exists |
| Select a node by clicking the canvas | A pixel to node map | gap |
| Edit attributes with validation | Sidecar rules (`validateOverrides()`), IR rules (`validateIr()`) | exists |
| Edit `x`, `y`, `width`, `height` | These are plain attrs in the IR | exists, with limits below |
| Undo and redo | Client-side stack of sidecar or IR patches | gap (client) |
| Save | Write `<page>.lvgl.json` (the sidecar endpoint, or a download), and export the page with its edits applied as `<page>.edited.ir.json` (a download) | exists |
| Export | `emitFromIr()` and `--from-ir` for XML, C, C++, Python | exists |
| Show diagnostics | `applySidecar()` diagnostics, `validateIr()` errors | exists |

**Move and resize.** The sample IR (`tests/golden-editor/ir_dashboard.json`) shows two situations. Nodes inside a flex container (`flex_flow: row` or `column`) carry `width` and `height` but no `x` or `y`; LVGL computes their position. Only nodes placed absolutely carry `x` and `y` (the `usage_label` and `bar` nodes). So v1 can resize any node that has `width` and `height`, and move only absolutely placed nodes. Moving a flex child means reordering it among its siblings, which is a structural IR edit. Free dragging of flex children is not supported.

**Palette.** The registry describes HTML recognizers: `build(node, ctx)` takes a Chromium-measured `UiNode` and returns a replacement `UiNode` (`src/recognize.mjs`). There is no function from `props` to an IR subtree in the registry, so the editor has its own: `src/component-builders.mjs` holds a builder for all 27 components (Card, Paper, Alert, Chip, Badge, Avatar, Icon, Divider, Progress, Slider, Switch, Text field, Select, App bar, Breadcrumbs, Pagination, Stepper, Toolbar, Snackbar, Modal, Drawer, Menu, Accordion, Date picker, Tabs, App bar with tabs, Bottom navigation). A builder takes the component's props and describes a small tree of plain widgets, which becomes the sidecar's own `add` operations, one per widget, parents first. So a component added from the palette is edited, moved, undone and saved exactly like a widget added from the **Add** row, and the widgets carry no marker that says they came from a component. What a builder makes mirrors what the converter makes for the same component (the same tags, attributes and colors as `tests/golden/*.xml`), and `tests/component-builders.test.mjs` keeps each builder's props equal to the registry's. The overlays and the accordion (Snackbar, Modal, Drawer, Menu, Accordion) are drawn as snapshots: an overlay as it looks open (its **Shown** box off makes it hidden, so a later edit can show it), the accordion as expanded or not. Nothing is wired to a button, because the sidecar's `add` cannot make the subject, event and binding tags that do that. The Date picker's header is a title row with two arrows, because `lv_calendar`'s own header is a hyphenated child tag the sidecar cannot add; the arrows do not change the month. Tabs and Bottom navigation are a native `lv_tabview`: the sidecar's `add` accepts `lv_tabview` and its three part tags (`lv_tabview-tab_bar`, `lv_tabview-tab`, `lv_tabview-tab_button`), so the tab view makes the bar, the pages and the checked state itself and a tap switches tabs with no code. A part goes only inside a tab view, and a tab view holds only its parts (a tab page holds ordinary widgets, a tab button holds icons); an operation that breaks this is skipped with a diagnostic, and the editor refuses the move or adds the widget after the tab view instead. App bar with tabs stays a plain-widget look-alike: its tabs switch panels elsewhere on the page through subjects and bindings the sidecar cannot add, and only the open tab's panel is drawn. Plain widgets (a `lv_button`, a `lv_label`) are added from the **Add** row.

### What it cannot do

| Not in v1 | Reason |
|---|---|
| Round-trip back to HTML, React or Vue | The converter is one-way; this is the stated non-goal. |
| Author a new component | Components are code (`match`, `build`) in `src/components/` or plugins, not data. |
| Insert any registry component from the palette | All 27 have builders. Tabs and Bottom navigation are a native `lv_tabview`; App bar with tabs is a plain-widget look-alike (see Palette above). |
| Multi-user editing | Local files only. |
| Edit fonts or images | Fonts are build artifacts of the original run (`src/ir.mjs`); `assets` lists names only. |
| Merge IR edits into a re-converted page | No merge exists. |
| Show hover or pressed states | The render program renders one state; `--click` only reaches navigation. |

[Back to Top](#editor)

## API Surface

| Piece | Where | CLI | Status |
|---|---|---|---|
| Registry export (palette and property panel data) | `src/registry-export.mjs`, `src/schemas/registry-export.schema.json`, `tests/golden-editor/registry.json` | `html2lvgl --export-registry [file\|-]` | exists |
| IR export | `exportIr()`, `stringifyIr()`, `writeIrFile()` in `src/ir.mjs` | `--export-ir <file\|dir\|->` | exists |
| IR import and validation | `importIr()`, `validateIr()`, `IrError`, `readIrFile()` | none | exists |
| IR schema | `tests/golden-editor/ir.schema.json` | none | exists |
| Emit from IR (no browser) | `emitFromIr()`, `runFromIr()` | `--from-ir <file.json>` (repeatable) | exists |
| Sidecar load, validate, apply | `loadOverrides()`, `validateOverrides()`, `applyOverrides()`, `applySidecar()`, `sidecarFor()`, `sidecarForIr()` | `--overrides`, auto-detected `<page>.lvgl.json` | exists |
| Watch-mode preview | `startPreview()` in `src/preview.mjs` | `--watch` | exists (source-driven, not IR-driven) |
| Render API: `POST /render` (IR to PNG), `GET /registry`, `POST /ir/validate`, `Renderer` interface | `src/render-api.mjs` | unknown | planned (lane C) |

### Gaps still needed

| Gap | Why the editor needs it | Proposed answer |
|---|---|---|
| Pixel to node map (hit-testing) | Click on the canvas must select a node. | **Done.** The render program's `--boxes` and the render API's `boxes` (below); `hitTest(boxes, x, y)` in `src/render-api.mjs` returns the deepest visible box under a point. |
| Render size argument | Canvas at the device size (`--size`). | **Done.** `--size=WxH` in the render program; `POST /render` accepts any `size` from 1 to 4096. A render program built before `--size` is detected (its picture has the wrong size) and answers `size_unsupported` with the rebuild command. |
| Read and write endpoints for `<page>.ir.json` and `<page>.lvgl.json` | Save and reopen. | **Sidecar half done** (`GET` and `PUT /sidecar/<name>`, started with `--workspace <dir>`): validated before writing, atomic, no sub-directories, no links followed. IR files are opened with the browser's file picker. There is no IR write endpoint, on purpose: the editor never overwrites the page's own IR file. **Export IR** gives the edited IR as a download instead (below). |
| Sidecar from an edit list | The editor holds edits; the sidecar is a diff against the converted view. | A pure function: `diffViewToSidecar(baseView, editedView)` returning a sidecar and a list of edits it cannot express. |
| Name provenance | Warn about unstable names. | Optionally add `meta.nameSource: "author" \| "derived"` to the IR; changes the schema, so it needs an `irVersion` decision. |
| Props to IR builder | Palette insert of components. | **Done for all 27 components** (`src/component-builders.mjs`); the others are added one at a time. |
| A tree path for nameless nodes | Tabview parts and behavior tags have no `name`. | Address by path from the nearest named ancestor, as `src/ir.mjs` suggests. |

### Hit-testing: what the IR carries and where it falls short

Verified against `tests/golden-editor/ir_dashboard.json` (screen 320x240):

- Every container has `width` and `height` in pixels. Absolute children have `x` and `y`. Flex children have no `x` or `y`.
- Labels often have neither (for example `label`, `value`, `label_2`), because their size comes from the text.
- Nothing stores the final rectangle that LVGL computes after flex layout, padding, gaps and alignment.

So a click position cannot be mapped to a node from the IR alone. A partial answer: walk `x`, `y`, `width` and `height` for absolutely placed nodes. It fails for everything in a flex container, which is most of a page.

The fix is a layout dump from the engine, now built (see the table above); the rest of this section is the reasoning that led to it.

The honest fix is a layout dump from the engine. After the final frame, the render program walks the widget tree and prints, for each named widget, `lv_obj_get_coords()` (absolute x1, y1, x2, y2). `find_by_name` already exists in `spike/render/main.c`, so the walk is a small addition. The render API returns the PNG and a `boxes` list `[{ name, x, y, width, height }]`. Hit-testing is then a client-side search for the deepest box containing the point. **Unverified:** that the XML runtime sets `name` on every widget (the harness already looks widgets up by name, which suggests yes for named ones) and that coordinates are stable after the last tick. A test on the golden pages would verify both.

[Back to Top](#editor)

## Risks and Build Plan

### Risks and open questions

| Item | Note |
|---|---|
| Hit-testing needs a harness change | Done in M0. A render program built before `--boxes` returns `boxes: null` and an info diagnostic; canvas selection is unavailable until `--build-render --rebuild`, and selection by tree still works. Boxes exist only for named widgets, so a click on an unnamed part (a tabview's internals) selects the nearest named ancestor. |
| Render latency is unmeasured | If one render takes over a second, live editing will feel slow. Mitigation: render on pause or on commit, not on every keystroke. |
| IR edits and re-conversion diverge | A user who edits the IR and later changes the HTML loses the edits. The editor must say so before the first structural edit. A real merge is a research item. |
| Unstable class-derived names | The sidecar can silently hit the wrong widget. Mitigated by warnings, not solved. |
| Palette inserts all 27 components | Registry `build()` works on browser-measured nodes, so each component needs its own props-to-widgets builder. A builder is small, but its look must match what the converter makes (a test builds every variant of each one and converts it). |
| IR schema may need to change | Name provenance and any layout boxes would change `irVersion`. Decide before the editor stores IR files at scale. |
| Preview API shape unverified | Lane C code was not available. Re-read `src/render-api.mjs` before starting the client. |
| Fidelity versus the browser | The render may not match the original web page; the editor shows the LVGL result, which is what matters, but users may be surprised. |
| Security | The server runs a native binary on generated XML. Keep it on loopback with a timeout. |
| WebAssembly feasibility | Answered by the M5 spike and the `WasmRenderer` built on it: it works (XML runtime, PNG, size, pixel parity, the editor's whole browser test). Hosting it is answered too: the `.wasm` is part of the editor's build ([Hosting the editor as a static site](#hosting-the-editor-as-a-static-site)). |
| Tailwind fit | Tailwind suits the panels. The canvas overlay is plain CSS. No conflict expected. |

### Build plan

| Milestone | Work | Exit criteria |
|---|---|---|
| M0: Contracts | Re-read lane C code. Write the TypeScript types for the registry export, IR and sidecar. Add `--size` and the `boxes` dump to the render harness. | Types generated from the JSON schemas; a test renders a golden page at 480x320 and returns boxes for every named widget. **Done.** The harness half is `--size`, `--boxes`, `boxes` in the render API and `hitTest`. The types are generated into `editor/src/generated/` from the three JSON Schemas (IR, registry export and a new sidecar schema, `src/schemas/sidecar.schema.json`, kept in step with `validateOverrides()` by a test), and a test fails when they are stale. |
| M1: Read-only viewer | Vite SPA, tree panel, canvas showing the render, diagnostics list. | Opens `ir_dashboard.json`, shows the tree and the render at 320x240. Selection by tree works. **Done** (`editor/`, see Running the editor). It also does what M3 lists for selection: a click on the canvas selects the widget, using the boxes. |
| M2: Property editing | Property panel from the registry and IR attrs, validation, sidecar writer, undo and redo, save endpoints. | Editing `width` of a named node writes a sidecar; `html2lvgl --overrides` on the source gives the same XML as the editor's export. **Done**, with one change from the plan: the panel is built from the node's own attributes, not from the registry. The registry describes the converter's components (their `data-lv-*` props), not the LVGL attributes of the nodes in an IR, so it cannot say what attributes a node may have; the panel offers the attribute names used in the page instead. Tested end to end: an edit written by the editor gives the same XML in `--from-ir` as in the editor's preview. |
| M3: Canvas | Click to select from boxes, selection overlay, resize handles, move for absolute nodes. | Clicking each named widget in the golden pages selects it. **Done.** Click-to-select came with M1. Dragging a widget moves it and eight handles resize it, for the widgets the layout allows (see Running the editor); the result is written to the sidecar as `x`, `y`, `width` and `height`, and the converter produces the same XML from the HTML page and from the IR with that sidecar. |
| M4: Structure | Reorder, delete, add plain widgets, IR save, "this page is now IR" marker. | `validateIr()` passes after each edit; `--from-ir` output equals the editor's export in all four formats. **Done, by another route than planned:** structure edits are sidecar operations (version 2: `structure` with `add` and `move`), so there is no IR switch and no "this page is now IR" marker. The exit criterion is met the same way as for M2 and M3: the converter produces identical XML from the HTML page and from the IR with the saved sidecar, and every widget the editor can add is emitted by all four emitters. The optional IR save is done as a download: **Export IR** in the toolbar (see "Exporting the page as IR" below). There are no IR file endpoints. |
| M5: Spike | Time-boxed WebAssembly spike against the criteria above. | A written pass or fail report; decision recorded in this file. **Done: pass.** See [Spike result (M5)](#spike-result-m5); the `WasmRenderer` itself is a follow-up. |

### Running the editor

The editor is a Vite, React and Tailwind single-page app in `editor/`, separate from the published package (it has its own `package.json` and lockfile and is not part of the npm workspaces). It needs the preview API and a render program:

```bash
html2lvgl --build-render            # once: builds the LVGL render program (git, cmake, a C compiler)
html2lvgl --preview-api --workspace .   # terminal 1: the preview API on 127.0.0.1:8787; --workspace is the directory the sidecars are saved in (add --fonts <dir> for custom fonts)
cd editor && npm ci && npm run dev  # terminal 2: the editor, with /api proxied to the preview API
```

Set `HTML2LVGL_PREVIEW_URL` if the preview API runs elsewhere. The editor opens on the committed dashboard example.

**Which engine draws the picture.** The toolbar shows it (`Renderer: WebAssembly` or `Renderer: render program`). By default the editor uses LVGL compiled to WebAssembly when the files are being served, and the preview API's render program when they are not; hover the badge to see why it fell back. `?engine=api` or `?engine=wasm` forces one (a forced `wasm` with no build shows a failure instead of falling back). The WebAssembly files are optional and are not in git: build them with Emscripten on the PATH (`source <emsdk>/emsdk_env.sh`), then

```bash
cd editor && npm run build:wasm   # writes wasm/lvgl_preview.js and .wasm (clones LVGL v9.4.0 unless one is given: --lvgl-dir)
npm run build                     # or npm run dev; the build includes both files, each with a content hash in its name
```

In the page the converter's own code does the work the preview API does: it validates the IR and the sidecar, applies the sidecar (adds, moves, attribute changes) and emits the XML, the same modules `--from-ir` uses, so the picture is the one the generated XML gives. It reads no files; there is no file system in the module. The preview API is still used for saving and loading the sidecar. The browser test runs the whole suite on either engine (`E2E_ENGINE=wasm npm run e2e`). **Open IR file** loads one made with `html2lvgl page.html --export-ir ir.json`.

What it does today (M1 to M4): a tree of the widgets (collapsible; unnamed nodes are shown dimmed because a click on the canvas cannot reach them), the LVGL render at 1x to 4x, a click on the picture selects the deepest named widget under the pointer and a click on a tree row outlines it on the picture, a panel with the selected node's attributes and its final on-screen rectangle (which differs from the `width` attribute when layout resizes it), and a diagnostics panel that shows the preview API's problems (an invalid IR lists every one). 

Editing (M2): the attributes of the selected widget are editable. A change is typed to the attribute (a number stays a number, a boolean is a drop-down, a `*_color` attribute gets a colour picker and is written as `0xrrggbb`) and is committed on Enter or when the field loses focus, so one edit is one undo step. An invalid value is refused where it is typed. Reset (↺) goes back to the page's value, ✕ removes an attribute, and the form under the table adds one (the names used in the page are suggested). **Remove widget** takes a widget and everything inside it out of the generated UI, and **Restore widget** brings it back. Every edit shows in the render after a short pause, and the tree marks edited widgets (●) and strikes through removed ones. Undo and redo (buttons, Ctrl+Z, Ctrl+Shift+Z) keep up to 200 steps. The edits are the page's **sidecar**, not changes to the IR file: **Save** (Ctrl+S) writes `<ir name>.lvgl.json` in the workspace through the preview API, and opening the page again loads it. A page converted from HTML keeps the edits when the HTML changes, and `html2lvgl --from-ir <dir>/<name>.ir.json` picks the same file up by itself, so the generated XML, C, C++ and Python include the edits. **Revert** discards what changed since the last save, and opening another file, or closing the tab, with unsaved edits asks first. Without `--workspace` the editor still edits and previews; Save is replaced by Download sidecar and Open sidecar… (see [Hosting the editor as a static site](#hosting-the-editor-as-a-static-site)).

Canvas editing (M3): the selected widget can be dragged on the picture to move it, and eight handles around it resize it. What is possible depends on how the page lays the widget out, because LVGL's flex layout places its children itself and ignores their `x` and `y`:

| The widget | Move | Resize |
|---|---|---|
| Child of a plain (absolutely positioned) parent | Yes: the drag writes `x` and `y` | Yes: eight handles; the west and north handles also change `x` and `y` so the opposite edge stays put |
| Child of a flex container | No: the canvas says it is placed by its parent's flex layout | Yes: the east, south and south-east handles |
| Child of a flex container with `flex_grow` | No | Not along the axis the layout stretches (width in a row, height in a column); the other axis, yes |
| Child of a grid, or aligned with `out_*`, or with a percentage `x` or `y` | No: the canvas says why | Yes, except for the grid case where the layout decides |
| The page itself | No | No |

A move adds the distance dragged to the widget's own `x` and `y`, so it works whatever the parent's padding is, and for a widget aligned to the right or bottom (`align="bottom_right"`) the offset grows the other way, which the drag follows. A resize starts from the size LVGL drew, so the widget follows the pointer even when the `width` attribute and the drawn size differ. While dragging, a dashed ghost shows where the widget will end up, with its position and size; the drag is one undo step (it changes `x` and `y` together); Escape abandons it, and a press that moves less than three pixels is a click. Arrow keys nudge the selected widget by one pixel, ten with Shift, for people who cannot drag. Anything the layout refuses shows a one-line reason under the picture instead of doing nothing.

Structure (M4): **Add** buttons above the tree add a plain widget (box, label, button, bar, slider, switch). It goes inside the selected widget if that can hold others, after it if not, or at the end of the page; a button comes with its label inside it. The new widget is selected, so you can name its text or colour straight away, and in a plain (non-flex) parent it starts at x 10, y 10 so it can be dragged. **Reorder and re-parent** by dragging a row in the tree (above or below another row to put it next to it, on the middle of a row to put it inside; a rose outline and a line under the tree say why a drop is not allowed), or with the **Up, Down, Out, In** buttons in the properties panel (Alt+Up and Alt+Down for the first two); a flex child can now be reordered even though the canvas cannot move it. **Delete** (the key, or Remove widget) takes an added widget back completely, with everything inside it and every edit that mentioned it, and marks an original widget removed. Added widgets are marked + in the tree and moved ones ⇅. All of it is undoable, and two moves in a row of the same widget count as one.

What is saved is version 2 of the sidecar: a `structure` list of operations applied in order, before the per-widget `nodes` overrides, so those can restyle an added widget. A sidecar without structure stays version 1, so older converters can still read it, and a version 2 file is refused by an older converter with a clear message instead of being half-applied. The format is in [FEATURES.md](FEATURES.md#sidecar-overrides).

Limits: only widgets with a name can be edited or moved (the sidecar addresses widgets by name; put `data-lv-name` on the element), nothing can be moved into or next to a widget whose parent has no name, only box-like widgets (the page, box, button, and a tab view for its own parts) can hold children, renaming and changing a widget's type are not offered, and the add menu has plain widgets only: adding a recognized component (a Material UI card, say) needs a per-component builder, which is a separate piece of work. Dragging rows in the tree is tested in Chromium; whether Firefox starts a drag from a button inside a draggable row is untested, and the move buttons are the keyboard and fallback route. The browser does not keep the file chosen with Open IR file, so a reload returns to the example page: open the file again and its saved sidecar loads by name.

Commands in `editor/`: `npm run typecheck`, `npm test` (Vitest: hit-testing, tree, IR file checks, API client, and a check that the generated types are current), `npm run generate:types` (after changing a schema), `npm run build`, and `npm run e2e` (a headless-Chromium smoke test of the built editor against a real preview API and render program). CI runs all of them.

### Hosting the editor as a static site

With the WebAssembly renderer the editor needs no server code: the page converts and draws everything itself. So the built `dist/` folder is a complete site you can put on any file host.

```bash
source <emsdk>/emsdk_env.sh        # Emscripten on the PATH, for the WebAssembly step
cd editor && npm ci
npm run build:static               # builds LVGL for WebAssembly, the editor, and checks the result: dist-static/
```

Upload `dist-static/` as it is. The CI job "LVGL on WebAssembly" also builds it on every change and keeps it as the `editor-static` artifact for two weeks, so a site can be tried or deployed without installing Emscripten.

**What the build gives a host to serve.** One `index.html`, a JavaScript file, a stylesheet, a small glue chunk (3 KB gzipped) and the `.wasm` (455 KB gzipped). Every URL is relative, so the same folder works from the root of a host or from any sub-path (`https://example.com/tools/editor/`) with no rebuild. The `.wasm` and the glue are bundled with a content hash in their names (`lvgl_preview-BJzIF1-i.wasm`), so a redeploy is never served from a stale browser cache: give the hashed files in `assets/` a long cache time (`Cache-Control: public, max-age=31536000, immutable`) and `index.html` none (`no-cache`). The host should serve `.wasm` as `application/wasm`, which nearly all do; if one does not, the page still works, with a console warning, because the browser falls back to a slower way of compiling it.

**What works without a preview API.** Opening an IR file (Open IR file, or the built-in example), the picture, selecting, editing attributes, drag and resize, add, move and delete, undo and redo, and the two things a file host cannot do for you, done in the browser instead:

- **Exporting the page as IR.** **Export IR** (always in the toolbar, with or without a preview API) downloads `<page>.edited.ir.json`: the page's IR with the sidecar's edits applied (added widgets, moves, attribute changes, removals), written in the form `--export-ir` writes. It uses the converter's own `applyOverrides`, so `html2lvgl --from-ir <page>.edited.ir.json` gives the same XML, C, C++ or Python as the page with its sidecar (a smoke-test step builds both and compares), and it needs no sidecar. The name is deliberately not `<page>.ir.json`: html2lvgl pairs an IR file with the sidecar of the same stem, and this file already holds the edits, so it must not meet the old sidecar and have them applied twice. If an edit cannot be applied (the same ones the converter skips, such as a move of a widget that is not there) the file is still written and the editor says which were left out; a sidecar or result that is not valid is refused with every problem listed and nothing is downloaded. The page's own IR file and sidecar are never changed. Opening the exported file in the editor starts it with no edits.
- **Keeping the edits.** With nowhere to save, Save is replaced by **Download sidecar** (also Ctrl+S): the browser saves the edits as `<page>.lvgl.json`, the very file the preview API would write (byte for byte; a test compares them), so it works with `html2lvgl --from-ir page.ir.json --overrides <page>.lvgl.json` or next to the page. **Open sidecar…** reads one back; its edits replace the current ones as a single step that Undo takes away, and a file that is not a sidecar is refused with every problem listed and changes nothing. A downloaded sidecar counts as saved, so the editor stops calling the edits unsaved. The same two buttons appear when the preview API is running without `--workspace`.
- **Custom fonts.** **Open fonts…** takes converted fonts (`<key>.bin`, from `lv_font_conv --format bin` or the `fonts/` folder a `--font-map` conversion writes; the key is the file name without `.bin`, the name the page's XML uses) and the WebAssembly renderer draws with them. A page that names a font nobody has loaded says so in Diagnostics, with the names to open, instead of silently drawing in the default font. A file that cannot be a font is skipped with the reason (not `.bin`, a name the XML could not use, empty, over 16 MB, or not an LVGL font) and the rest still load; **Fonts: n** shows how many are open, with ✕ to forget them. Fonts from a preview API's `--fonts` directory and fonts opened here are used together (a name in both takes the one opened here). They are for the WebAssembly renderer; when the editor is drawing through the preview API's render program the button says so, because that program reads its own directory.

**Kept in this browser.** Reloading the page or closing the tab does not lose your work. The editor keeps, in this browser's IndexedDB on this device (nothing is sent anywhere):

- *the page being edited*: its IR, its file name, the edits, and the saved state the edits are compared with (so "unsaved" is still true after a reload), written about half a second after the last change and when the tab is hidden or closed;
- *the fonts opened with Open fonts…*.

On the next visit the page and its edits come back before anything is drawn, with a notice ("Restored fontpage.json from your last visit with 1 edit") and a **Start fresh** button that forgets them and opens the example. The fonts come back too; ✕ next to "Fonts: n" forgets them for good. **Only one page is kept:** opening another IR file replaces it (and asks first if there are unsaved edits, as before). **Not kept:** undo history, the selection, the zoom, and the preview API's own state. The editor does not ask before closing a tab with unsaved edits when it is keeping them.

This is for work with nowhere else to go. **With a preview API workspace the sidecar file is the truth**, so nothing about the page is kept in the browser and what the API sends replaces whatever is here (the fonts are kept either way). A browser that will not store anything (a private window, or storage turned off), or is full, says so in the same notice, and the download buttons still work. A kept record that cannot be used (from another version of the editor, or damaged) is thrown away with a message rather than half-loaded. The IR and the fonts are stored as they are, so anything sensitive in a page is on this device until you start fresh, forget the fonts, or clear the site's data in the browser.

**Options.** `npm run build:static -- --out <dir>` chooses the folder. `--api-base <url>` builds the site for a preview API at that URL instead of none (the API must allow the site's origin: `html2lvgl --preview-api --allow-origin https://example.com`). For a build with `npm run build`, `VITE_PREVIEW_API=off` means no API and `VITE_API_BASE=<url>` is where it is (the default is `/api`, which the dev server and `vite preview` proxy).

**Checking a build.** `npm run check:static` checks `dist/` without a browser (relative URLs, no absolute `/assets/` anywhere, a production bundle, one hashed `.wasm` that the JavaScript refers to). `npm run e2e:static` serves a build from a sub-path with a bare file server (no preview API, no proxy, `application/wasm` for `.wasm`, a 404 page for everything else) and drives it in Chromium; with `--no-api-requests` it also asserts that the page never asks for an API. CI runs both.

**GitHub Pages**, as an example (not enabled in this repository; it publishes the site, so it is yours to turn on). In a workflow that runs `npm run build:static` in `editor/` after installing Emscripten (`git clone --depth 1 https://github.com/emscripten-core/emsdk && ./emsdk install 7.0.1 && ./emsdk activate 7.0.1`, then `source ./emsdk_env.sh`), upload `editor/dist-static` with `actions/upload-pages-artifact` and deploy it with `actions/deploy-pages`. Because the URLs are relative, the project-page path (`/<repository>/`) needs no setting.

[Back to Top](#editor)

---

[Back to README](./README.md)
