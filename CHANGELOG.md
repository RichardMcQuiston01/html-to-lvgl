# CHANGELOG

## [Unreleased]

### Changed

- **npm publishing uses trusted publishing (OIDC)** instead of an `NPM_TOKEN` secret. Both publish workflows ask GitHub for a short-lived identity (`id-token: write`) and install the latest npm first; each package needs a trusted publisher entry on npmjs.com (see `DEVELOPMENT.md`). Nothing in the package changes.

## [0.15.0] - 2026-12-29

The converter's behavior changes in one place: a sidecar's structure `add` and `move` now accept a native tab view and its parts (they were refused before), and refuse a tab button placed before a tab page. Nothing else in the converter or the command line changes, and output for existing sidecars is identical, except that a sidecar with an `lv_tabview` tag in a structure `add`, which the validator used to reject, is now accepted. The editor (`editor/`, not published) gets native Tabs and Bottom navigation.

**Upgrading:** nothing is required.

### Added

- **A sidecar can add a native tab view.** A structure `add` now accepts `lv_tabview` and its three part tags, `lv_tabview-tab_bar`, `lv_tabview-tab` and `lv_tabview-tab_button` (the tag pattern allows one hyphenated part). A part goes only inside a tab view and a tab view holds only its parts; a tab page holds ordinary widgets and a tab button holds icons. A tab page or button stays in the tab view it was made for, because its buttons are numbered by its pages. Every tab page comes before every tab button (the C and MicroPython output gets a button by its index when it reaches it). An operation that breaks either rule is skipped with an `OVERRIDE_STRUCTURE_INVALID` diagnostic that says why. New exports in `src/overrides-structure.mjs`: `PART_PARENTS`, `isPartTag`, `whyNotHold`, `whyBadOrder` and `canHold`.
- **The editor's Tabs and Bottom navigation components are a native tab view**, not plain-widget look-alikes: the tab view makes the bar, the pages and the checked state, so a tap switches tabs in every output format. App bar with tabs stays plain widgets, because its tabs switch panels elsewhere on the page through subjects the sidecar cannot add. Adding a widget with a tab view or a tab bar selected puts it after the tab view.

### Fixed

- **The sidecar JSON Schema accepts the native tab view's part tags** (`src/schemas/sidecar.schema.json`, and the editor's generated type), so a sidecar saved after adding Tabs passes the published schema as well as `validateOverrides`.
- **A tab button whose page was removed is dropped**, with an `OVERRIDE_STRUCTURE_INVALID` diagnostic (`dropOrphanTabButtons`, exported from `src/overrides-structure.mjs`). Buttons are numbered by their pages, and the C and MicroPython output asks for a button by its number, so one without a page asked for a widget that does not exist. In the editor, taking back an added tab page also takes back the last tab button.

## [0.14.0] - 2026-12-16

Nothing in the converter or the command line changes: this release is all in the editor (`editor/`, which is not published). The only traces in the npm package are three small files under `src/` that the editor imports: two type declarations, `src/sidecar-store.d.mts` and `src/fonts-dir.d.mts`, and a new browser-safe module with its types, `src/component-builders.mjs` and `.d.mts`. Nothing in the converter or the command line imports them. (`src/ir-core.d.mts` also gains the type of `stringifyIr`, which already existed.) The package's own output is identical to 0.13.0.

**Upgrading:** nothing is required. The editor is not published; build it from this repository (`editor/`).

### Added

- **Export IR in the editor.** A new **Export IR** button downloads `<page>.edited.ir.json`: the page's IR with the edits applied (added widgets, moves, attribute changes and removals), in the form `--export-ir` writes, so `html2lvgl --from-ir` builds it as it is, with no sidecar, into exactly what the page with its sidecar gives. The name is not `<page>.ir.json` on purpose: html2lvgl pairs an IR file with the sidecar of the same stem, and this file already holds the edits. Edits the converter would skip are reported and left out; anything invalid is refused with the reasons. It works with or without a preview API, and never changes the page's own files.
- **The editor's palette adds components.** A new **Components** section in the left panel adds a Card, Alert, Chip, Badge, Divider or Progress where the selection says (inside it, or after it), with its props set in a small form: variant, severity, message, value, range and so on. Each is a few plain widgets, added as the sidecar's own `add` operations, so Undo, drag, Delete and Save work on it as they do on any added widget. What is built mirrors what the converter makes for the same component, and a test converts every variant of every builder. The new module is `src/component-builders.mjs` (browser-safe, no imports);.
- **Eleven more components in the editor's palette.** Paper, Avatar, Icon, Slider, Switch, Text field, Select, App bar, Breadcrumbs, Pagination and Stepper join the six already there, so 17 of the 27 components can be added from the **Components** section. Props that are lists (a select's options, the breadcrumbs, the step names) are typed in comma-separated, and a number such as a page count or the current page is range-checked in words before anything is added. Avatar has no picture prop, because a picture needs an image file the page does not have. The other ten (Accordion, Modal, Drawer, Menu, Snackbar, Date picker, Tabs, App bar with tabs, Bottom navigation, Toolbar) are overlays, hidden states or a native tab view, and are not built yet.
- **Seven more components in the editor's palette.** Toolbar, Snackbar, Modal, Drawer, Menu, Accordion and Date picker join the 17 already there, so 24 of the 27 components can be added from the **Components** section. The overlays are drawn as they look when open (a **Shown** box off hides one) and the accordion as expanded or not; none is wired to a button, because the sidecar's `add` cannot make the event and binding tags for that. Tabs, App bar with tabs and Bottom navigation are not there: their native tab-view part tags are not something `add` accepts. A builder that places its own widget (a pinned bar, a drawer) now keeps its position in a page that does not lay out its children, instead of being moved to 10, 10.
- **Tabs, App bar with tabs and Bottom navigation in the editor's palette.** That makes all 27 components addable from the **Components** section. They are look-alikes made of plain widgets (a bar of flat buttons and a panel), not a native tab view, because the sidecar's `add` does not accept the tab view's part tags: only the open tab's panel is drawn and the bar does not switch tabs. Tabs takes a bar position (top, bottom, left, right), a list of tab labels and which one is open.
- **The editor keeps your work in the browser between visits.** Reloading or closing the tab no longer loses the page you were editing, its edits, or the fonts you opened. They are kept in this browser's IndexedDB on this device (nothing is sent anywhere) and put back before anything is drawn, with a notice that has a **Start fresh** button; ✕ on "Fonts: n" forgets the fonts. This is for work with nowhere else to go: **with a preview API workspace nothing about the page is kept**, because the sidecar file is the truth. One page is kept at a time (opening another replaces it), undo history is not kept, and the editor no longer asks before closing a tab with unsaved edits when it is keeping them. A browser that will not store anything, or is full, says so and the download buttons still work, and a kept record that cannot be used is thrown away with a message. The browser test reloads the real editor in Chromium to check all of this, including a damaged record and a browser with no storage. See [EDITOR.md](EDITOR.md#hosting-the-editor-as-a-static-site).
- **Download and open the edits as a sidecar file, in the editor.** With nowhere to save (a static site, or a preview API started without `--workspace`) Save becomes **Download sidecar**, also on Ctrl+S: the browser saves `<page>.lvgl.json`, the very file the preview API would write (a test compares the two byte for byte), ready for `html2lvgl --from-ir page.ir.json --overrides <page>.lvgl.json`. **Open sidecar…** reads one back, as one undoable step; a file that is not valid JSON, or not a valid sidecar, is refused with every problem listed and changes nothing. A downloaded sidecar counts as saved, so the editor stops calling the edits unsaved.
- **Open custom fonts in the editor.** **Open fonts…** takes converted fonts (`<key>.bin`, from `lv_font_conv --format bin` or a `--font-map` conversion) and the WebAssembly renderer draws with them, so a site with no preview API can preview a page that uses a custom typeface. A page that names a font nobody has loaded now says so in Diagnostics, with the names to open, instead of silently drawing in the default font. A file that cannot be a font (wrong extension or name, empty, over 16 MB, or not an LVGL font, which is checked before LVGL sees it) is skipped with the reason and the rest load; fonts from the preview API's `--fonts` directory and fonts opened here work together. They are kept in the browser between visits (next entry).
- **The editor can be hosted as a static site.** `npm run build:static` in `editor/` builds LVGL for WebAssembly and the editor, and checks the result: a `dist-static/` folder to upload to any file host, with no server code at all. The URLs are relative, so it works from the root of a host or from any sub-path, and the `.wasm` and its glue are bundled with a content hash in their names, so a redeploy is never served from a stale cache. Before this the editor's page was blank under a sub-path (it asked for `/assets/...` from the host root), and the `.wasm` was an unversioned loose file that had to be copied in by hand. Without a preview API a static site opens IR files, draws, and edits, and keeps edits and fonts in the browser (next entry). `scripts/check-static.mjs` (`npm run check:static`) checks a build without a browser, `e2e/static.mjs` (`npm run e2e:static`) serves it from a sub-path with a bare file server and drives it in Chromium, and CI runs both, keeps the site as the `editor-static` artifact for two weeks, and adds the sub-path check to the editor job. `--api-base <url>` builds a site for a preview API elsewhere. See [EDITOR.md](EDITOR.md#hosting-the-editor-as-a-static-site).

### Changed

- **With no preview API the editor is calm.** A host that answers `/api/...` with a page (a static host's 404, or `index.html` for every path) is now treated as "no preview API here", not as a broken response, so the page no longer shows "LOAD invalid_response" and "FONTS invalid_response" errors and no longer asks for a sidecar and fonts it cannot get. The editor probes once at start (`/api/health`), or not at all in a build made with `VITE_PREVIEW_API=off`; the "Preview API: offline" badge explains, and Save says why it is off. Start the preview API and reload to use it.
- **The WebAssembly build goes in `editor/wasm/`** (git-ignored) instead of `editor/public/wasm/`, and `vite build` bundles it. If you built it before, run `npm run build:wasm` again. `VITE_API_BASE` sets where a build looks for the preview API (default `/api`).
- **`vite build` always makes a production build.** A shell that exports `NODE_ENV=development` made it bundle React's development build without a word: about 50% bigger and slower, and it runs effects twice. The config now warns and builds for production, and `check:static` fails on a development bundle.

### Fixed

- **Two numbers about the editor's WebAssembly renderer were wrong.** Measured on production builds, an edit shows in the editor in about 143 ms with either engine (the earlier "about 15 ms sooner" came from React development builds and is within noise), and the in-page converter adds 138 KB (43 KB gzipped) to the editor's JavaScript, which is 274 KB before and 412 KB after (the earlier 489 and 622 KB were development builds; the 43 KB gzipped figure stands). Corrected in [EDITOR.md](EDITOR.md#spike-result-m5); the 0.12.0 entry above is left as written.

## [0.13.0] - 2026-12-01

This release adds `--fonts <dir>` to `html2lvgl --preview-api`, so pages that use custom fonts can be previewed in the editor; nothing else in the converter changes. Generated output is identical to 0.12.0, and the render program's sources are unchanged, so there is nothing to rebuild. The editor itself is in the repository and not in the npm package. The version is a minor bump for the new option, the new `GET /fonts` routes and the new `src/fonts-dir.mjs`.

**Upgrading:** nothing is required. `--fonts` is optional; without it the preview API behaves as before, and `GET /fonts` answers with an empty list.

### Added

- **Custom fonts in the editor's preview, on both engines.** `html2lvgl --preview-api --fonts <dir>` takes a directory of converted fonts (`<key>.bin`, the `fonts/` folder a `--font-map` conversion writes; the key is the name the page's XML uses). The render program is given every font in it (read on each render, so a new or changed font is used without restarting, and is part of the render cache key), and `GET /fonts` and `GET /fonts/<key>` serve them so the editor's WebAssembly renderer can load the same fonts. Only regular `<key>.bin` files up to 16 MB are used; names are restricted to letters, digits, `_` and `-`, and links are skipped. The editor fetches the fonts when it starts and when a page is opened, stages them once per WebAssembly instance, and starts a fresh instance when a font changed (LVGL cannot replace one). The browser test checks that a converted TrueType font is drawn pixel-identically by the editor and by the native render program. Before this neither engine could preview a custom font. See [EDITOR.md](EDITOR.md#spike-result-m5).

## [0.12.0] - 2026-12-01

This release changes nothing for people who run `html2lvgl` from the command line: the generated output is identical, and the render program's sources are unchanged, so there is nothing to rebuild. What changed is underneath. The code that turns an IR and a sidecar into LVGL XML no longer imports Node built-ins, so the editor can run it in the browser, and the editor (in the repository, not in the npm package) can now draw with LVGL compiled to WebAssembly. The version is a minor bump because of new modules and one removed file.

**Upgrading:** `src/font-metrics.json` is gone; the same data is `src/font-metrics.mjs` (`export default {...}`), which is what `src/fonts.mjs` now imports. Because the package exports `./src/*`, a program that read the JSON file by that deep path needs to import the `.mjs` instead; nothing in this repository did. Everything else keeps working: `src/ir.mjs` and `src/overrides.mjs` still export everything they did.

### Added

- **The editor can draw with LVGL in WebAssembly, in the page (editor `WasmRenderer`).** When `editor/public/wasm/` has the build (`npm run build:wasm` in `editor/`, needs Emscripten), the editor runs the converter's own IR, sidecar and XML code in the browser and renders with LVGL compiled to WebAssembly, so previewing needs no native render program and no preview API (saving the sidecar still does). Without the files it uses the preview API as before; `?engine=api` or `?engine=wasm` forces one, and a toolbar badge shows which is in use. The pictures are pixel-identical to the render program's. Measured through the editor, an edit shows about 15 ms sooner (about 165 ms against 180 ms, of which 120 ms is the editor's own wait), and the editor's JavaScript grows by about 42 KB gzipped. The browser test suite runs on either engine and CI runs it on WebAssembly. Details and limits (no custom fonts yet) in [EDITOR.md](EDITOR.md#running-the-editor).

- **A WebAssembly build of LVGL, as the editor's M5 spike (`spike/wasm/`, not part of the npm package).** The result is a pass: the render program's own `main.c` built with Emscripten gives the same pixels on all 36 golden pages, and a small in-process API (`api.c`) renders a page in about 2.5 ms in one live instance, in Node and in Chromium, from about 450 KB gzipped, with a font, a PNG and components loaded from memory. A CI job runs the checks. The decision (add a `WasmRenderer` to the editor behind the existing `Renderer` interface and keep the render program as the reference) is in [EDITOR.md](EDITOR.md#spike-result-m5); nothing in the converter or the editor changes yet.



### Changed

- **The IR, sidecar and XML-emission code no longer imports Node built-ins** (no change in behaviour or output). The IR logic is now in `src/ir-core.mjs` and the sidecar logic in `src/overrides-core.mjs`; `src/ir.mjs` and `src/overrides.mjs` re-export them and keep the file reading and writing, so every existing import works. `src/font-metrics.json` became `src/font-metrics.mjs` (a data module, regenerated by `npm run metrics`), and `lookupKey` moved to `src/font-lookup.mjs`. This is groundwork for running the preview in the editor's browser tab; a test (`tests/browser-safe.test.mjs`) fails if a Node import is added to that path.

## [0.11.0] - 2026-11-18

A visual editor for pages now exists in the repository (`editor/`; it is not part of the npm package), and the converter gained what it needs, so this is a minor bump: sidecar version 2 (add and move widgets), widget boxes and any-size rendering in the render program, and a sidecar save API in the preview server. Generated output for existing pages and existing sidecars does not change.

**Upgrading:** a sidecar the editor writes with added or moved widgets declares `"version": 2` and needs this version of the converter; an older converter refuses it with a clear message instead of ignoring the operations. A sidecar with only attribute changes stays version 1. Run `html2lvgl --build-render` again to get the render program that reports widget boxes (it is rebuilt automatically because its install folder is named for a hash of its sources); an older render program still works for `--watch`, and the preview API tells you when it needs the rebuild.

### Added

- **Add, reorder and delete widgets in the editor (editor milestone M4).** **Add** buttons put a plain widget (box, label, button with its label, bar, slider, switch) inside or after the selected one. Drag a row in the tree to move a widget next to another or inside it, or use Up, Down, Out and In (Alt+Up and Alt+Down); a flex child, which the canvas cannot move, can be reordered this way. Delete takes an added widget back completely and marks an original one removed. Added and moved widgets are marked in the tree, and all of it undoes. See [EDITOR.md](EDITOR.md#running-the-editor).
- **Sidecar version 2: `structure` operations (`add` and `move`).** A sidecar can now add widgets and move them, not just change attributes and remove. The operations are by widget name, apply in order before `nodes`, and a bad one is skipped with `OVERRIDE_STRUCTURE_INVALID` while the rest still apply. A sidecar with structure must say `"version": 2`; one without stays version 1 so older converters can read it, and an older converter refuses a version 2 file with a clear message. The converter (`--overrides`, `<page>.lvgl.json`, `--from-ir`), the preview API and the editor all use one pure module (`src/overrides-structure.mjs`), so the editor shows exactly the tree the converter builds. The preview API writes the lowest version that fits. See [FEATURES.md](FEATURES.md#adding-and-moving-widgets-version-2).
- **Drag and resize on the editor's canvas (editor milestone M3).** Drag the selected widget to move it and use the eight handles to resize it; the result is saved to the sidecar as `x`, `y`, `width` and `height`, as one undo step. A dashed ghost shows where the widget will land, with its position and size; Escape abandons the drag; arrow keys nudge by 1 pixel (10 with Shift). What can move or resize follows the layout: LVGL's flex layout ignores `x` and `y`, so a flex child can be resized (not along a `flex_grow` axis) but not moved, and a refused drag shows the reason under the picture. See [EDITOR.md](EDITOR.md#running-the-editor) for the table. The browser test converts an HTML page of absolutely positioned elements with the real CLI, drags and resizes in Chromium, saves, and checks that `--overrides` on the HTML and `--from-ir` on the IR give identical XML.
- **The editor can edit and save (editor milestone M2).** Select a widget and change its attributes (typed inputs, a colour picker, add and remove attributes), remove a widget and its children, and undo and redo (up to 200 steps, Ctrl+Z and Ctrl+Shift+Z). Edits show in the render after a short pause. They are saved as the page's sidecar, `<name>.lvgl.json`, not as changes to the IR, so they survive converting the page again and `html2lvgl --from-ir` applies them. Without `--workspace` the editor still edits and previews. Details and limits (named widgets only, no add, move or rename) are in [EDITOR.md](EDITOR.md#running-the-editor).
- **Preview API: `--workspace <dir>`, `GET` and `PUT /sidecar/<name>`, and `sidecar` in `POST /render`.** `PUT` validates the sidecar and writes `<dir>/<name>.lvgl.json` atomically; the name is restricted to the IR's name characters, nothing outside the workspace is touched, links are never followed, and without `--workspace` the endpoint answers 501. `POST /render` applies an optional `sidecar` to the IR before rendering, exactly as `--from-ir` does, and the file-reference safety check runs on the result. A bad sidecar is `invalid_sidecar` (422) with every problem listed. See [FEATURES.md](FEATURES.md#editor-groundwork).
- **A read-only visual editor** (`editor/`, not published to npm): a Vite, React and Tailwind app that opens an IR file and shows the widget tree, the LVGL render at 1x to 4x, and a panel with the selected widget's attributes and final on-screen rectangle. A click on the picture selects the deepest named widget under the pointer (using the render's `boxes`), and a click on a tree row outlines it on the picture. Problems from the preview API, including every error of an invalid IR, are listed. Editing and saving are the first entry above. Start it with `html2lvgl --preview-api` and `npm run dev` in `editor/`; see [EDITOR.md](EDITOR.md#running-the-editor). CI typechecks, unit-tests and builds it and runs a headless-browser smoke test against the real preview API and render program.
- **TypeScript types for the converter's JSON contracts**, generated into `editor/src/generated/` from the IR, registry-export and (new) sidecar JSON Schemas, with a test that fails when they are stale. `src/schemas/sidecar.schema.json` is the new schema; `tests/sidecar-schema.test.mjs` checks it accepts and rejects the same documents as `validateOverrides()`.
- **The render program reports where every widget is, and renders at any size.** The editor needs to turn a click on the picture into a widget. The render program has two new options: `--size=WxH` (1 to 4096 in each dimension, default 320x240) and `--boxes=<file.json>`, which writes the final rectangle of every named widget after layout. The preview API passes both: `POST /render` takes any size, and `POST /render?format=json` returns `boxes` (`{ name, x, y, width, height, depth, hidden }` in tree order, limited to widgets the IR names). `hitTest(boxes, x, y)` in `src/render-api.mjs` returns the deepest visible widget under a point. Checked against the real render program on the dashboard example: LVGL gives every IR node its name and a rectangle inside the screen. A render program built from an older release is detected: a wrong-sized picture answers `size_unsupported`, and a missing boxes file gives `boxes: null` and an info diagnostic, both with the rebuild command. See [EDITOR.md](EDITOR.md) and [FEATURES.md](FEATURES.md#editor-groundwork).

### Fixed

- `html2lvgl --build-render` now prints only the built program's path on stdout. Git's and CMake's output used to share stdout, so `RENDER_BIN=$(html2lvgl --build-render)` captured the whole build log. That output now goes to stderr.
- A render program built by `--build-render` is now installed under a name that includes a hash of its sources, and the LVGL clone is kept separately. Before, an upgrade that changed the render program's C code would silently keep using the binary built by the previous version. Now the next `--build-render` builds a new binary without cloning LVGL again.

## [0.10.0] - 2026-11-10

The render program can now be built from an npm install, which makes `--preview-api` and `--watch` usable without a repository checkout. It is a new command and a larger package (the render sources, about 14 kB), so this is a minor bump. Generated output does not change.

### Added

- **`html2lvgl --build-render` builds the native render program from an npm install.** Before, `--preview-api` and `--watch` needed a repository checkout, because the package did not ship the render program and `POST /render` answered `render_binary_missing`. The package now includes the render program's C sources (`spike/render/`, about 14 kB). `--build-render` clones LVGL v9.4.0 (or uses `--lvgl-dir`), runs CMake, and installs the binary in a per-user cache (`$HTML2LVGL_CACHE_DIR`, `$XDG_CACHE_HOME/html2lvgl` or `~/.cache/html2lvgl`) that is searched after `--render-bin`, `$HTML2LVGL_RENDER_BIN` and `spike/build/render`. It needs `git`, `cmake` and a C compiler. `--rebuild` forces a rebuild. Error messages and the preview server's "no render program" notice now point to it. A prebuilt binary is not shipped, since it would be specific to one platform. See [FEATURES.md](FEATURES.md#render-program).

## [0.9.0] - 2026-11-08

AppBar tabs, page-wide label sizing and the editor groundwork (registry export, IR export/import, preview API) are new capabilities, so this is a minor bump. Generated output changes for pages with sibling labels of the same CSS size and for AppBar tab layouts, so regenerate any checked-in output.

### Added

- **Editor groundwork** (Phase 11). The pieces a future visual editor needs, tested and usable from the command line today. The editor itself is not built; its design is in [EDITOR.md](EDITOR.md). See [FEATURES.md](FEATURES.md#editor-groundwork).
  - `html2lvgl --export-registry [file|-]` writes every component's props, slots and signals as JSON (27 core components, plus plugin components with `--plugin`), checked against a JSON Schema and a committed golden.
  - `--export-ir <file|dir|->` writes the converted widget tree as stable JSON, and `--from-ir <file.json>` runs only the emitters on it, with no browser. Regenerating XML, C, C++ and MicroPython from an exported IR is byte-identical to converting the page directly, tested over every golden fixture.
  - `html2lvgl --preview-api [--port 8787]` starts a local HTTP server: `POST /render` turns an IR into a PNG, `POST /ir/validate` checks one, `GET /registry` serves the palette data. Rendering sits behind a documented `Renderer` interface; the first implementation drives the native LVGL render program (find it with `--render-bin`, `$HTML2LVGL_RENDER_BIN` or `spike/build/render`) with a result cache, a concurrency queue, a 30 second timeout and clear error codes.
- **Tabs inside an AppBar now work.** The most common Material UI layout, `AppBar > Toolbar + Tabs` with the `tabpanel` elements further down the page, and a plain `<header role="banner">` holding a `tablist`, used to report `UNSUPPORTED_WIDGET` and keep plain boxes. A new `appbar-tabs` recognizer keeps the AppBar (pinning, elevation and toolbar included), the panels, and anything between them as ordinary boxes, and makes the tabs real: the open tab comes from `aria-selected` or `Mui-selected`, tapping a tab switches the panel, and icons in tabs are kept. The open tab is an LVGL subject: each tab button sets it and carries a checked look, and each panel hides unless it is the open one. It works in XML, C, C++ and MicroPython, and CI click-tests all four. Tabs outside an AppBar still use `lv_tabview`, unchanged.
- The state-binding part of the behavior system gained `bindState`, emitted as `bind_state_if_*` in XML, `lv_obj_bind_state_if_*` in C and C++, and `obj.bind_state_if_*` in MicroPython.

### Fixed

- `--export-ir <dir>` for a single page crashed with `EISDIR`. A directory (existing, or a path ending in a separator) now gets `<name>.ir.json` inside it.
- **Sibling labels with the same CSS font size now share one built-in font size.** Before, each label stepped down one Montserrat size only if its own text was wider than its browser box, so two labels with the same CSS size could differ: a stepper's "Cart" and "Delivery" rendered at 10 and "Pay" at 12, and "Pay" clipped at the screen edge. Labels are now grouped page-wide by CSS size, family, weight and style, and a group steps down at most one size, only when one of its labels would otherwise overflow. Custom fonts, flex-managed labels and multi-line labels are unaffected. Measured over 41 example pages, mean fidelity against Chromium moves from 94.602 to 94.603 and the groups of mixed sizes per page go from 5 to 0; three pages change.

### Changed

- Label font sizes in the breadcrumbs, `material_ui` and `material-ui-forms-2` goldens moved to their group's shared size (breadcrumb separators now match their links, and the stepper's "Pay" matches "Cart" and "Delivery"). Regenerate checked-in output if you want the new sizes.

### Known limits

- Editor groundwork: the native render program is not shipped in the npm package. `--preview-api` serves `/registry` and `/ir/validate` from an npm install, but `POST /render` answers `render_binary_missing` until you build the render program from a repository checkout (`spike/`) and pass it with `--render-bin` or `$HTML2LVGL_RENDER_BIN`. The stock render program is compiled at 320x240, so the preview API rejects other sizes with `size_unsupported`. The IR does not carry post-layout positions (in the committed example only 2 of 22 nodes have `x` and `y`), so a click on the canvas cannot yet be mapped to a widget, and the component palette cannot insert a new recognized component, only plain widgets. The sidecar can set or remove attributes and remove a node, but not rename, add or move one, so IR edits are lost when the source page is converted again. [EDITOR.md](EDITOR.md) lists these gaps and the plan.
- Tabs in an AppBar: a scrollable strip with more tabs than fit is clipped, the extra tabs are unreachable, and the scroll arrows are lost; a tab icon keeps its page-load colour in both states; and panels that React does not mount until selected (`{value === index && children}`) show nothing and report `UNSUPPORTED_WIDGET`, so render all panels (hidden) to convert them. A tab strip with no panels still reports `UNSUPPORTED_WIDGET`.
- A label that is still too wide at the smallest built-in size (montserrat_10) can clip; for example a text field's floating label "Device name" is 67 px wide in a 61 px box. Use a custom font (`--font-map`) or shorten the label.

### Plugin packages

- **`@richardmcquiston01/html-to-lvgl-vue` and `@richardmcquiston01/html-to-lvgl-mui` 0.1.1.** Both packages now declare the Ko-fi funding link (`https://ko-fi.com/P1V529Z7ZP`), so `npm fund` and the npm page show it. They are otherwise identical to 0.1.0, and still require core 0.8.0 or later. Plugin packages are versioned and tagged separately from the core (`vue-vX.Y.Z`, `mui-vX.Y.Z`); see [DEVELOPMENT.md](DEVELOPMENT.md#releasing).

## [0.8.0] - 2026-11-06

URL mode, working library plugins and a documented plugin seam are new capabilities in `src/`, so this is a minor bump. It is also the first core version the two new plugin packages (`@richardmcquiston01/html-to-lvgl-vue` and `-mui`) can run on: they require core 0.8.0 or later, so publish this release before them. Generated output for existing pages does not change.

### Added

- **URL mode.** `html2lvgl http://localhost:4200/ -o out/` converts a built or running app through the same extractor, so every component works. It accepts `http://`, `https://` and `file://`, takes several URLs as linked screens, and adds `--wait-for <selector>`, `--wait-ms <n>`, `--timeout <ms>` and `--block-external`. Errors name the URL and the fix; URLs with credentials are refused; `--watch` is not supported with URLs. See [FEATURES.md](FEATURES.md#url-input).
- **Library plugins work.** A plugin's `recognizers` now join recognition for every input, with a defined precedence (core first, then plugins in load order; highest score wins; ties reported; `override: true` to replace a core definition) and reload in `--watch`. A new diagnostic `PLUGIN_RECOGNIZER_REJECTED` reports an invalid recognizer without stopping the others.
- **Framework data for recognizers.** A plugin that sets `wantsFrameworkData` gets `node.framework` (component name and chain). The React plugin fills it, and a Material UI component is now stamped even though emotion renders an empty `Insertion` beside it.
- **Source locations from plugins.** `data-lv-source="file:line"` is the supported way for a plugin to give `TODO.txt` author locations (the converter never calls `sourceOf`, which remains an optional helper taking a CSS selector). A plugin can stamp `data-lv-source="file:line"`; `TODO.txt` then names the original file and line.
- **Workspaces.** The repository is now an npm workspace (`packages/*`). The published core package is unchanged apart from the new files in `src`.
- **Documented entry points.** The core gains an `exports` map: `@richardmcquiston01/html-to-lvgl/extract`, `/plugin` and `/recognize` are documented entries, and existing `./src/*` deep imports keep working. A framework plugin imports the extractor from `/extract`.
- **Plugin packages publish separately.** Tags `vue-vX.Y.Z` and `mui-vX.Y.Z` run a new workflow, `publish-packages.yml`, that publishes only that package after the same guards as the core (tag on `main`, tag matches the package version, tests pass) plus a check that the plugin's core peer range is satisfied by the published core. A manual dry run is available. Plain `X.Y.Z` tags still publish only the core, through the unchanged `publish.yml`. See [DEVELOPMENT.md](DEVELOPMENT.md#releasing).
- **Two plugin packages**, versioned separately: `@richardmcquiston01/html-to-lvgl-vue` for `.vue` single-file components, and `@richardmcquiston01/html-to-lvgl-mui` with Material UI recognizers (Checkbox, FormControlLabel, Radio, Rating, icons as LVGL symbols, Button naming and pressed color) that match by React component name. See [FEATURES.md](FEATURES.md#plugins).

### Known limits

- The Vue plugin takes one snapshot of the first flush and rejects SCSS, Less, `<style module>` and `v-bind()` in CSS. Component names and lines need Vue's development build, which the plugin always bundles.
- The Material UI plugin needs the React plugin and React's development build. Indeterminate Checkbox shows LVGL's checkmark, half stars are not drawn, Radio circles are not interactive, and outlined or text Buttons get no pressed color.
- A framework plugin needs the core's extractor at run time, imported from the documented `/extract` entry. The plugins require core 0.8.0 or later, so release the core first.
- Inside this repository `legacy-peer-deps=true` (a root `.npmrc`) lets `npm ci` work while the plugins peer on a core version that is not yet published. It does not affect anyone installing the packages.
- The plugin publish workflow has been checked structurally and has not run on GitHub; run its dry run first.
- URL inputs ignore plugin file selection and sidecar files.

## [0.7.0] - 2026-11-06

Twelve native widget remaps (tabs, bottom navigation, select, menu, snackbar, switch, slider, progress, text field, date picker, stepper, pagination), so this is a minor bump. Generated output changes for existing pages that use these controls: a `<textarea>` is now an `lv_textarea` instead of an empty box, and a native `<select>` takes the page's box styling, so regenerate any checked-in output.

### Added

- **Native widget remaps** (Phase 9). ARIA and Material UI components that have an LVGL widget now convert to it, with the first frame read from ARIA: `tabs` and `bottom-navigation` (`lv_tabview`), `select` (`lv_dropdown`), `switch` (`lv_switch`), `slider` (`lv_slider`, including a two-thumb range slider), `progress` (`lv_bar` and `lv_arc`), `textfield` (`lv_textarea` with the page's border and a static floating label) and `date-picker` (`lv_calendar`). `menu` and `snackbar` use the Phase 8 behavior system. `stepper` and `pagination` are composites. All work in XML, C, C++ and MicroPython, and CI click-tests the interactive ones. Two Material UI settings screens (`examples/components/material-ui-forms*.html`) use many of them together, and a click-driven check shows they do not disturb each other. See [FEATURES.md](FEATURES.md#native-widget-remaps).
- New diagnostic `UNSUPPORTED_WIDGET`: a component matched a pattern but cannot be mapped with confidence, so the plain boxes are kept.
- `<textarea>` now converts to an `lv_textarea` (it was an empty box). The extractor keeps its value and placeholder, `<label for>`, and `disabled` on inputs, and measures hidden popup menus and option lists.
- Style attributes can chain states and parts (`style_bg_color:checked:indicator`) in all four output formats.

### Changed

- A Select whose Material UI Menu is portaled to the end of `<body>` is now linked to its popup instead of reporting `UNSUPPORTED_WIDGET`.
- A native `<select>` now takes the page's box (fill, border, radius) instead of LVGL's default dropdown look.

### Known limits

- Indeterminate progress is a static arc or bar (`lv_spinner` has no XML tag in 9.4).
- The calendar marks one day (the selected day, else today), always starts the week on Sunday, and a Material UI date picker scores lower against the browser because LVGL draws its own theme.
- Tabs drop their icons; bottom-navigation icons are static placeholders; a Snackbar does not auto-dismiss; a closed Material UI Select or Menu that is not mounted in the page cannot be read.
- Tabs inside an AppBar (`MuiAppBar` holding `MuiToolbar` and `MuiTabs`) stay unconverted and report `UNSUPPORTED_WIDGET`; the shrink-to-fit text step can give sibling labels (stepper steps, a shrunk text field label) different font sizes, which can clip a label with the fallback font; an accordion's group claim also makes a page `body` that holds a single accordion a flex column so the page reflows.
- In MicroPython XML output, a calendar header hangs the pinned binding (different attribute names); use `--format py`.

## [0.6.0] - 2026-11-06

Three stateful components (Accordion, Modal, Drawer) and a round of converter fidelity fixes, so this is a minor bump. Generated output changes for existing pages: badges, translucent colors, buttons without a background, padded text, negative margins, one-sided borders and Material UI widget names all come out differently, so regenerate any checked-in output. The donate link also moved from PayPal to Ko-fi.

### Added

- **Stateful components** (Phase 8): `accordion`, `modal` and `drawer`. An Accordion item is a trigger with `aria-expanded` and `aria-controls` (or `MuiAccordion-root`, or an `accordion` class); a Modal is a `role="dialog"` or `alertdialog` (or `MuiDialog-root`); a Drawer is a dialog docked to a screen edge (or `MuiDrawer-root`). State lives in LVGL subjects: the trigger toggles or sets one, and the target binds the `hidden` flag to it. A Modal becomes a full-screen floating overlay with a 50% backdrop (a backdrop tap closes it, except for an `alertdialog`). A Drawer becomes a scrim plus a panel slid in and out by an `<animations>` timeline from any of the four edges. Collapsed panels and closed dialogs named by `aria-controls` are measured at their open size.
- **Behavior in every format.** XML writes `subject_toggle_event`, `subject_set_int_event`, `bind_flag_if_*` and `play_timeline_event`, plus a generated `globals.xml` of subjects. C and C++ use `lv_subject_t`, `lv_obj_add_subject_*_event`, `lv_obj_bind_flag_if_*` and `lv_anim_timeline_t`. MicroPython uses `lv.subject_t` with small callback helpers (the pinned binding lacks the toggle and set helpers and timelines) and `lv.anim_t` lists. Library XML components are not available in MicroPython output (it writes a comment). CI click-tests the same Accordion, Modal and Drawer scenarios on XML, C, C++ and MicroPython.
- New diagnostics `BEHAVIOR_SUBJECT_UNDECLARED`, `BEHAVIOR_SUBJECT_CONFLICT` and `BEHAVIOR_TIMELINE_CONFLICT`.
- `html2lvgl --version` (`-v`) prints the package version.

### Changed

- The donate link moved from PayPal to Ko-fi (`https://ko-fi.com/P1V529Z7ZP`): the README now has the Ko-fi badge under the author lines and in its Buy Me a Coffee section (the QR image `donate.png` is removed), and the `funding` entry in `package.json` points at Ko-fi, so `npm fund` and the npm page show it. Added `.github/FUNDING.yml` for GitHub's Sponsor button.
- A wrapper is collapsed based on its own parent's layout, not its grandparent's, so wrappers inside a flex row keep their margins (the Material UI example's avatar spacing now matches the browser).
- A `<button>` honors `text-align: left` and `right`.
- C and Python size `content` as `LV_SIZE_CONTENT` / `lv.SIZE_CONTENT`.
- **Children can draw outside their parent.** A box that a child overhangs gets `overflow_visible` and an invisible outline for the extended-draw size, so badges are no longer clipped. C, C++ and Python now write the `overflow_visible` flag.
- A rounded `overflow: hidden` box that holds an image gets `style_clip_corner`, so photo avatars have round corners.
- `rgba()` alpha on borders and text becomes `style_border_opa` and `style_text_opa`.
- A `<button>` or link with no background is transparent instead of LVGL's default blue.
- A padded text-only block keeps its padding, negative margins are kept, and `text-transform` is applied to the label text.
- A border drawn on one side only (left, right or top) becomes `style_border_side`. LVGL takes one side per object, so a border on two or more different sides still collapses to one.
- Links that become plain labels (single-page output, or an href that is not a sibling screen) are no longer reported as `TOUCH_TARGET_SMALL`.
- Unrecognized Material UI parts and `css-<hash>` classes get readable widget names (`icon_button`, `card_header_title`) instead of `muiiconbutton_root`. Generated names in existing Material UI output change.
- The render harness prints an error naming `LV_MEM_SIZE` when LVGL runs out of memory, instead of hanging.

### Known limits

- Stateful components: an overlay covers its own screen only (no `lv_layer_top()`); every button inside a dialog closes it; there is no chevron rotation (icons are placeholders); `aria-expanded` is read once at conversion time; a Material UI accordion header label can clip by a few pixels because of font metrics.
- An empty spacer toolbar still costs an object, because removing it is not provably layout-safe.
- The icon recognizer places an icon outline at the top-left of its button without an offset.

## [0.5.1] - 2026-11-03

### Changed

- README donate QR image is now 180 px wide instead of filling the page.

## [0.5.0] - 2026-10-31

`src/` gained new capabilities (ten recognized components, pinned app bars, touch-target notes), so this is a minor bump. One default changes what the CLI writes: a page with a small button or link now produces a `TODO.txt`; see the note under Changed, and pass `--min-touch-target 0` to turn it off.

### Added

- **Ten recognized components** (Phase 7): `card`, `paper`, `divider`, `chip`, `avatar`, `badge`, `alert`, `appbar`, `toolbar` and `breadcrumbs`. Each is recognized from its ARIA role or markup, from Material UI class names, or from a generic library class, and is named in the generated code. See [FEATURES.md](FEATURES.md#components) for the signals and limits.
- **Pinned app bars.** An app bar with `position: fixed` or `sticky` is emitted with the LVGL `floating` flag in XML, C, C++ and Python, so it stays put while the page scrolls.
- **Touch-target notes.** A button, select, textarea, link, checkbox, radio, range or submit input, `data-lv-link` element, or element with a button, link, checkbox, radio, switch, slider, tab, menuitem or option role under 30 px is reported as `TOUCH_TARGET_SMALL` (info) in `TODO.txt` and `diagnostics.json`. Text-style inputs are not checked. `--min-touch-target <px>` changes the minimum; `0` turns it off. Generated output does not change.

### Changed

- A multi-layer `box-shadow` (Material UI elevation) now keeps its largest layer instead of the first, and inset layers are skipped.
- A percentage `border-radius` now resolves against the box, so `50%` on an avatar is a circle instead of 50 px. An elliptical corner such as `12px 50%` uses its horizontal value in its own unit.
- Generated widget names stay unique when a numbered name collides with another name on the page (a widget called `item_2` next to two `item`s).
- The `warnings` array that `convert()` returns leaves out the new info-level touch-target notes, so existing consumers see the same list.
- Because the touch-target check is on by default, running the CLI on a page with a small button or link now writes a `TODO.txt` that did not exist before.
- The donate link moved from Stripe to PayPal: the README's Buy Me a Coffee section, its QR image (`donate.png`, replacing `donate.svg`), and the `funding` entry in `package.json`, so `npm fund` and the npm page now show the PayPal link.

### Known limits

- A badge that overhangs its anchor is clipped by LVGL, and a photo avatar keeps square corners, until a converter change emits the overflow and corner-clip settings.
- CSS-drawn parts such as Bootstrap's breadcrumb `/` separators are not reproduced.

## [0.4.0] - 2026-10-27

`src/` gained new capabilities (diagnostics and `TODO.txt`, plugins, icon placeholders, sidecar overrides), so this is a minor bump. One fix renames generated widgets; see the upgrade note under Fixed.

### Added

- **Design doc:** `COMPONENTS.md` describes ARIA-first recognition of complex components (Accordion, Drawer, Modal, and others), the component registry, `TODO.txt` diagnostics, framework and library plugins, and constraints for a future drag-and-drop editor. `ROADMAP.md` now plans Phases 5 to 11 as parallel agent lanes.

- **Plugin discovery:** `--plugin <package-or-path>` (repeatable) and `html2lvgl.config.mjs` (`export default { plugins: [...] }`, next to the input or in the working directory) load input plugins, chosen by file extension. Every plugin is validated; an invalid one prints all its errors and is skipped. React input now runs through a built-in plugin (`src/plugins/react.mjs`) with identical output; `src/extract-react.mjs` is a thin wrapper.

- **Icon placeholders:** an `<svg>`, a Material UI icon, or a Material Icons, Font Awesome, Bootstrap Icons or Boxicons icon font element used to be skipped with a `TAG_UNSUPPORTED` warning. It now becomes a named, fixed-size, outlined `lv_obj` called `icon_<hint>` (`icon_menu`, `icon_menu_2`, ...), and `TODO.txt` says how to replace it with an `lv_image` or a symbol label. The name in `TODO.txt` matches the generated file.
- **Sidecar overrides:** `<page>.lvgl.json` (found next to the page) or `--overrides <file>` changes generated widgets without editing the HTML, by widget name: set, replace or remove attributes, or remove a widget. It applies to XML, C, C++ and Python output. Problems are reported as `OVERRIDE_FILE_INVALID`, `OVERRIDE_TARGET_UNKNOWN` (with the closest names) and `OVERRIDE_ATTR_INVALID`. See FEATURES.md, "Sidecar Overrides".
- **ARIA linking (internal):** `aria-controls` and `aria-owns` are paired with the element they name, hidden ones included, and `aria-labelledby` and `aria-describedby` are exposed for dialogs. A `aria-controls` that names no element is reported as `ARIA_TARGET_MISSING`. Nothing uses the links yet; the Accordion, Drawer and Modal components in later phases do.
- **Component recognition (internal):** a pass in front of the converter (`src/recognize.mjs`) finds components that no tag names, from a registry of definitions (`name`, `match`, `props`, `slots`, `build`). It is ARIA-first, `data-lv-widget` always wins, and a definition that throws is reported as `RECOGNIZER_ERROR` while the page converts as before. Every node gets a stable key. `convert()` accepts a `registry` option. The built-in registry holds only the icon placeholder for now; the first components arrive in the next phase.
- **The extractor records more of the page:** `role`, every `aria-*` attribute, all classes, `data-testid`, and whether the element is hidden. Hidden elements (`display: none`, `visibility: hidden`, zero size) are kept in the extracted tree so a component can read them, bounded to 12 levels and 2000 nodes. Conversion output and font planning ignore them, and the `--debug` JSON omits them.

### Changed

- **`--watch` honors plugins:** watch mode loads input through the plugin loader, so `--plugin` and `html2lvgl.config.mjs` plugins work there too. A plugin that fails to load shows its errors in the preview and the server keeps running.
- **Diagnostic locations use stable keys:** the source location in `TODO.txt` and `diagnostics.json` was a bare tag such as `<div>`. It is now the element's key: `name:<data-lv-name>`, `#<id>`, or a path such as `body/div[0]/button[1]`.
- **Warnings are now coded diagnostics:** every converter warning has a stable code and a `Fix:` line. The CLI writes `TODO.txt` and `diagnostics.json` to the output directory and prints one summary line instead of one line per warning. Neither file is written when there is nothing to report, and stale copies are deleted. `convert()` still returns `warnings` strings and now also returns `diagnostics`. New code: `COMPONENT_ATTR_NOT_PROPPABLE`.
- **Publishing now runs on a version tag, not on a push to `release`:** `publish.yml` triggers when a tag like `0.3.0` or `v0.3.0` is pushed. It refuses to publish unless the tagged commit is on `main` and the tag matches the `package.json` version.

### Fixed

- **A name you give a button or a text container now goes on the widget, not on its label.** For `<button data-lv-name="save">Save</button>`, the generated `lv_button` was named `save_2` and its inner `lv_label` was named `save`, so `lv_obj_get_child_by_name(parent, "save")` returned the label and a sidecar override aimed at `save` changed the label instead of the button. The same happened for `id` and class-derived names, for navigation links, and for a `div` that has both its own text and child elements. The widget is now named first and its label takes the `_2`. This matches how a decorated text block (a title bar or badge) was already named. Pages whose buttons have no `data-lv-name`, `id` or class are unchanged, since their widget and label never shared a name.
  - **Upgrade note:** generated names change for any named button, link or text container. If your own code looks those widgets up by name, swap the `name` and `name_2` lookups. The XML, C, C++ and Python output all change in the same way, and only the names differ.
- `data-lv-widget` naming a built-in widget (such as `label`) on an icon-font element is honored again; icon recognition no longer overrides it.
- Hidden icons are skipped instead of becoming visible placeholders, and an icon's `aria-hidden` wrapper rule now reads the extractor's real field.
- Icon placeholders and other widgets can no longer end up with the same generated name (for example a widget named `icon_menu_2` next to two menu icons), which broke generated C and C++.
- Sidecar overrides accept state suffixes such as `style_bg_color:pressed`.
- `--watch` now applies `--overrides` (or the automatic sidecar) and rebuilds when the sidecar, or a plugin's own file type, changes.
- An `aria-hidden` icon wrapper is only replaced by a placeholder when it holds nothing but SVGs, so a badge count or label beside the icon is no longer dropped.

## [0.3.0] - 2026-10-20

`src/` gained a new annotation attribute (`data-lv-link`), so this is a minor bump.

### Added

- **`data-lv-link` annotation attribute:** extends multi-screen navigation (previously `<a href>`-only) to any element — a `<button>`, a clickable card `<div>`, anything that isn't semantically an anchor. `data-lv-link="settings.html"` resolves against the set of pages being converted together exactly like `<a href>` already does (same file-matching, same hash/query stripping), reusing the same `emitLink()` path so the generated `lv_button` + `screen_create_event` is identical regardless of which attribute triggered it. An explicit `data-lv-link` overrides a conflicting `href` on the same element; a target that doesn't match any converted page warns and falls back to the element's normal (non-navigating) widget mapping, rather than silently doing nothing. The optimizer's wrapper-collapse pass now also preserves `data-lv-link` the same way it already preserves `data-lv-widget`/`data-lv-name`, so the annotation can't be stripped off an otherwise-inert wrapper before `convert.mjs` sees it. `examples/nav/settings.html`'s "Back to Home" link is now a `<button data-lv-link="home.html">` instead of an `<a href>`, demonstrating the new attribute alongside `examples/nav/home.html`'s existing plain link — verified end-to-end with a real conversion and a real `--click=to_home` navigation test against LVGL v9.4.0.

### Changed

- Added a `funding` entry to `package.json`, so `npm fund` and the npm page show the donate link.
- Rewrote `README.md` and split its long sections into `FEATURES.md`, `MICROPYTHON.md`, and `DEVELOPMENT.md`.
- Synced the stale version in `package-lock.json` (it still said `0.1.1`).

## [0.2.0] - 2026-09-18

`src/` gained a genuinely new capability since `0.1.2` (`--format py`), so this is a real minor bump, not a republish.

### Added

- **MicroPython (ESP32 spike, now CI-wired):** `lv_micropython`'s ESP32 port builds against real ESP-IDF v5.2.2 with the same `lv_conf.h` patches already committed for the unix port, and the resulting firmware boots and runs the LVGL binding (`import lvgl`, `lv.xml_create()`, ...) under Espressif's own QEMU-Xtensa emulator — real Xtensa-architecture validation, not just the unix port's x86 build. Espressif's QEMU fork emulates the CPU/flash/UART but no display peripheral, so this proves boot-and-execute, not renders-correctly; real hardware is still needed for that. A new `validate-esp32-micropython` CI job runs this on every PR. GitHub Actions' runners turned out to have unrestricted network access (confirmed by the job's own first real run failing for unrelated reasons, not a network block), so the spike's four workarounds are kept as a deliberate, more hermetic build rather than removed: explicit version pins instead of trusting a constraints file, a vendored `mdns` component instead of the managed-component registry, `0xFF`-padded flash images (not `0x00`), and a new `spike/esp32/qemu_boot_test.py` — a `pexpect`-based driver that paces paste-mode input on the REPL's own line echo, replacing the spike's hand-tuned sleep loop. Getting the job green on real CI (as opposed to the sandbox it was developed in) surfaced three more real gaps the manual spike run never hit: the ESP32 board build needs the same full submodule set (`berkeley-db`, `micropython-lib`, ...) the unix port's job does, not just the LVGL binding submodule; `actions/cache` saves on job failure too, which can seed a cache key with an incomplete checkout if not guarded against; and this QEMU build links `libSDL2` even with `-display none`. See `spike/esp32/README.md` for the full writeup and reproduction steps.
- **MicroPython (Phase 3):** a new `--format py` backend (`src/emit-py.mjs`) emits idiomatic `ui_<name>.py` — plain `lv.*` calls against `lv_binding_micropython`'s auto-generated API, no `lv_xml` runtime dependency. The mapping was verified against a real generated binding (built `lv_micropython`'s unix port at CI's pinned commit and introspected it directly) rather than assumed from the C emitter's macro names, which caught two real divergences: `lv_slider`/`lv_bar` have no separate min/max setters on the pinned binding's vendored LVGL, only `set_range(min, max)`, and `LV_ANIM_OFF` isn't an enum constant at all (`lv_anim_enable_t` is a plain `bool`). Custom fonts/images are passed as runtime `fonts`/`images` dict arguments to `ui_create()` since Python has no compile-time linkage to borrow from C's `extern` declarations; multi-screen navigation uses a lazy `import ui_<screen>` inside the click callback rather than a top-level import, avoiding a circular import between two screens that link to each other. The `validate-micropython-xml` CI job now also calls every golden's generated `ui_create()` directly (not just a syntax check), including a real click-driven cross-screen navigation test and a custom-font test through the real `lv_font_conv` pipeline. Also fixed: the pinned binding's `lv_conf.h` only enabled 3 of the 13 Montserrat sizes html2lvgl's font table uses, which the XML path silently tolerated (a missing font just doesn't render) but raw `lv.font_montserrat_N` attribute access can't — patched to enable all 13, incidentally also improving the existing XML CI job's font fidelity. See README's "Using with MicroPython" section and `src/emit-py.mjs`'s module doc comment for the full detail.

## [0.1.2] - 2026-09-15

Docs/CI-only release — nothing under `src/` changed, so the published package contents are identical to `0.1.1`.

### Added

- **MicroPython (Phase 1):** documented using `--format xml` output directly with `lv_micropython` / `lv_binding_micropython` — `lv.xml_init()` + `lv.xml_component_register_from_data()` usage, `<component>` vs `<screen>` root instantiation, and the `.bin`-fonts-alongside-XML convention for custom fonts (already the natural output of `--font-map`, no new CLI code). See README's "Using with MicroPython" section.
- **MicroPython (Phase 2):** a `validate-micropython-xml` CI job builds `lv_micropython`'s unix port and renders every golden XML through it, the same way `validate-xml` already does for the C harness. Found and documented two real, version-specific limitations in the pinned binding's vendored LVGL (v9.3.0-era) rather than working around them — see `spike/micropython/README.md`'s "Known limitations". `spike/micropython/render_xml.py` now mirrors `spike/render/main.c`'s CLI exactly (`--click=`, `--font=name=path`, dependency XML files as positional args) instead of a `[fonts-dir]` shortcut, and a third `lv_conf.h` flag (`LV_USE_OBJ_NAME`) was added to the binding config patch to support `--click`'s name-based widget lookup.

## [0.1.1] - 2026-08-22

### Fixed

- `esbuild` and `lv_font_conv` were listed under `devDependencies`, so the published npm package never installed them. Since `src/cli.mjs` statically imports `extract-react.mjs`, which imports `esbuild` unconditionally, **every** conversion via a globally-installed `html2lvgl` failed at startup with `ERR_MODULE_NOT_FOUND` — not just React input or `--font-map`. Moved both to `dependencies`.

## [0.1.0] - 2026-08-20

First public npm release, and the initial feature set, built in phases (see `RESEARCH.md` and `PLAN.md` for the underlying feasibility research).

### Changed

- Prepared for the first public npm release: package renamed to the scoped `@richardmcquiston01/html-to-lvgl`, license switched to Apache-2.0 (`LICENSE` added), `repository`/`homepage`/`bugs`/`author` metadata added, `publishConfig.access: public` set, and `files` scoped to `src` for the published tarball.

### Added

- **Core pipeline (Phases 0–2):** headless-Chromium (Playwright) extraction of resolved layout/styles, mapped onto LVGL XML (`lv_xml` v9.4 runtime syntax). CSS flexbox → LVGL flex, CSS grid → LVGL grid, block/absolute layout via exact Chromium coordinates, two-stop `linear-gradient`, `box-shadow`, `:hover`/`:active` → pressed-state styles, scrollable overflow containers, and widget mapping for buttons, text, range/checkbox/text/password inputs, `select`, `progress`, `table`, and `img`. An optimizer pass collapses inert single-child wrapper divs.
- **React input (Phase 3):** `.jsx`/`.tsx` entry points bundled with esbuild and mounted in headless Chromium; repeated components are turned into reusable, parameterized LVGL XML components via React-fiber-tree walking. Plain HTML can opt into the same componentization with `data-lv-component`.
- **C and C++ output:** `--format c/cpp/both` emit self-contained `ui_<name>.c/.h` or `.cpp/.hpp` (no `lv_xml` runtime dependency), pixel-identical to the XML backend.
- **Multi-screen navigation:** passing multiple pages emits one `<screen>` per page (or one `ui_<screen>_create` per screen in C/C++) with `<a href>` links wired into navigation buttons via `screen_create_event`.
- **Custom fonts:** `--font-map` converts each distinct family/weight/size actually used on the page with `lv_font_conv`, subset to the characters that appear, with automatic `@font-face` discovery and a Montserrat fallback for anything unmapped.
- **Watch mode:** `--watch` rebuilds on save and serves a live side-by-side preview (Chromium reference, LVGL render, fidelity score, warnings) over SSE.
- **Annotation attributes:** `data-lv-widget`, `data-lv-name`, `data-lv-ignore`, `data-lv-component` for overriding the automatic mapping.
- **Fidelity scoring:** `scripts/fidelity.mjs` pixel-scores a conversion; current examples score 79–94%.
- **MicroPython feasibility spike** (`spike/micropython/`): validates that existing `--format xml` output loads unmodified; full MicroPython output support is tracked separately (see `PLAN.md`).
- CI: unit/golden-file tests, plus building the spike C/C++ render harness against real LVGL v9.4.0 to validate every golden XML, C, and C++ file end-to-end.
