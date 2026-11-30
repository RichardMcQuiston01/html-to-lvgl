# LVGL on WebAssembly (editor milestone M5 spike)

Question: can the editor's preview run in the browser, on LVGL compiled to
WebAssembly, instead of the native render program behind the preview API? The
criteria are in [EDITOR.md](../../EDITOR.md#recommendation); the result and the
decision are in [EDITOR.md](../../EDITOR.md#spike-result-m5).

## What is here

| File | What it is |
|---|---|
| `CMakeLists.txt` | Two Emscripten targets over the same LVGL v9.4.0: `render_wasm` (the **unchanged** `../render/main.c`, run under Node with the same arguments as the native program) and `lvgl_preview` (the in-process API, below). |
| `lv_conf.h` | The render program's `lv_conf.h` plus two options: `LV_USE_LODEPNG` (draw a PNG) and `LV_USE_FS_MEMFS` (load a font `.bin` from memory). |
| `api.c` | One module instance that renders many pages: `stage_component`, `stage_font`, `stage_image`, `render_page`, then `pixels`, `boxes_json`, `last_error`. Everything is passed as memory buffers; there is no file system (`-sFILESYSTEM=0`). |
| `compare.mjs` | Renders every golden page with the native program and with `render_wasm`, and compares the pixels. |
| `bench.mjs` | Exercises the in-process API under Node: fidelity, other sizes, frame time, memory, boxes, a font, a PNG and a component from memory. |
| `browser-check.mjs` | Runs the in-process API in Chromium and draws to a canvas. |

CI runs all three scripts (job "LVGL on WebAssembly"). The editor uses `api.c` through `editor/src/lib/wasmRenderer.ts`; `npm run build:wasm` in `editor/` builds it for the editor.

## Building and running

```sh
git clone --depth 1 --branch v9.4.0 https://github.com/lvgl/lvgl.git /tmp/lvgl
cmake -S spike/render -B /tmp/native -DLVGL_DIR=/tmp/lvgl -DCMAKE_BUILD_TYPE=Release && cmake --build /tmp/native -j
# Emscripten (the spike used 7.0.1): https://emscripten.org/docs/getting_started/downloads.html
source /path/to/emsdk/emsdk_env.sh
emcmake cmake -S spike/wasm -B /tmp/wasm -DLVGL_DIR=/tmp/lvgl -DCMAKE_BUILD_TYPE=Release && cmake --build /tmp/wasm -j

node spike/wasm/compare.mjs --native /tmp/native/render --wasm /tmp/wasm/render.js
node spike/wasm/bench.mjs --module /tmp/wasm/lvgl_preview.js --native /tmp/native/render --font some_font.bin
node spike/wasm/browser-check.mjs --build /tmp/wasm      # E2E_CHROMIUM=<path> if Playwright's Chromium is not installed
```

## What the build found

- **LVGL 9.4.0's `lv_deinit()` cannot be followed by `lv_init()`.** The XML widget
  registry is a static linked list whose nodes live in LVGL's heap; `lv_deinit()`
  resets the heap but not the pointer, so the second `lv_init()` walks dangling
  nodes and loops forever. The in-process API therefore initialises LVGL once per
  instance and, per render, unregisters the previous page, deletes the screens it
  made, and registers the new XML. The heap does not grow over repeated renders.
- **`lv_xml_init()` runs inside `lv_init()`.** `../render/main.c` calls it a second
  time, which is harmless for a process that renders once and exits.
- **An assertion failure cannot be recovered from** (`LV_ASSERT_HANDLER` aborts the
  module); the host must create a fresh instance. An unknown widget tag is only
  logged by LVGL, so the page renders without it.
- **Fonts and images are registered once per instance.** The XML runtime has no
  way to replace a registered font or image; a new version needs a new instance.
  Components are different: staging one again replaces it.
- **Build the wasm outside the repository.** The repository's `package.json` says
  `"type": "module"`, so Node loads the `render.js` that Emscripten writes for the
  `render_wasm` target (CommonJS-style, it calls `require`) as an ES module and it fails
  with "require is not defined". CI builds into `$RUNNER_TEMP`; the commands above use `/tmp`.
- A view gets the theme's 2 px border unless the page says `style_border_width="0"`;
  a pixel probe in a test must allow for it.
