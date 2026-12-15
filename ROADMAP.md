# Roadmap

## Status

All originally planned phases (0–4) are complete, and so are Phases 5, 6 and 7 (diagnostics, the plugin seam, the component registry, and the first ten static components): `html2lvgl` converts plain HTML and React/JSX into LVGL XML, plain C, or C++, with flex/grid layout, real font metrics, componentized React output, multi-screen navigation, watch-mode preview, and CI validation against LVGL v9.4.0.

## Delivered phases

**Phase 0 — Spike (proof of concept).** Validated the core extract → convert → XML loop against three sample pages, rendered on a real LVGL v9.4 simulator at ~90% visual fidelity. See [`spike/README.md`](spike/README.md) for the writeup and side-by-side screenshots.

**Phase 1 — MVP CLI.** The rendered-mode pipeline (Playwright extraction), the element-tree IR, and the XML emitter. Containers with flex + absolute positioning, labels, buttons, images, sliders, checkboxes, switches; core style subset (colors, borders, radius, padding, fonts via `lv_font_conv`, images via converter). Golden-file tests and CI validation against real LVGL.

**Phase 2 — Fidelity & breadth.** Grid layout, gradients/shadows, style-state mapping (`:hover`/`:active` → pressed styles), scrollable regions, `lv_table`, the wrapper-collapse optimizer, screenshot-diff fidelity scoring, multi-screen navigation (`<a href>` → `screen_create_event`), and direct C emission (`--format c`).

**Phase 3 — React input.** `.jsx`/`.tsx` entry points bundled with esbuild and mounted in headless Chromium; component boundaries are identified by walking the React fiber tree and turned into reusable, parameterized LVGL XML components. Plain HTML can opt into the same mechanism by hand with `data-lv-component`.

**Phase 4 — Developer experience.** Watch mode with a live side-by-side preview server (`--watch`), annotation attributes (`data-lv-widget`, `data-lv-name`, `data-lv-ignore`, `data-lv-component`) for overriding the automatic mapping, and a C++ output backend (`--format cpp`) with a documented asset-linkage story.

**Phase 5 — Diagnostics and plugin seam.** Every converter warning is now a coded diagnostic (`src/diagnostics.mjs`) with a "do this" fix line. A run writes `TODO.txt` (grouped by output file) and `diagnostics.json`, and the console prints a one-line summary. React input moved behind a plugin contract (`src/plugin.mjs`, `src/plugins/react.mjs`, `src/plugin-loader.mjs`) with `--plugin` and `html2lvgl.config.mjs` discovery, and with no change in output. A spike (`spike/subjects/`, a CI job against LVGL v9.4.0) confirmed that the Accordion, Modal and Drawer patterns work in pure XML: subjects, toggle and bind tags, per-instance state through a string prop, a floating in-screen overlay, and a `translate_x` timeline. The findings are in [COMPONENTS.md](COMPONENTS.md) and [`spike/subjects/README.md`](spike/subjects/README.md).

**Phase 6 — Extraction and registry.** The converter can now see ARIA state and hidden content and match a component from a registry. The extractor records `role`, `aria-*`, classes and `data-testid`, and keeps hidden subtrees (bounded) instead of dropping them. A recognition pass (`src/recognize.mjs`) offers each node to a registry of definitions, with stable node keys, `data-lv-widget` as an override, and errors reported as diagnostics instead of crashes. Icons become named placeholders with a `TODO.txt` fix line. `aria-controls` triggers are linked to their targets. Sidecar overrides (`<page>.lvgl.json`) change generated widgets by name without editing the HTML. `--watch` honors plugins, and diagnostics report real node keys. A review of the combined branch found and fixed a naming bug that older conversions had: a named button's label took the name and the button got `_2`. See [FEATURES.md](FEATURES.md) and [COMPONENTS.md](COMPONENTS.md).

**Phase 7 — Static components.** Ten components are now recognized and named: card, paper, divider, chip, avatar, badge, alert, app bar, toolbar and breadcrumbs, each from its ARIA role or markup, Material UI class names, or a generic library class. A fixed or sticky app bar is emitted with the LVGL `floating` flag in XML, C, C++ and Python, and was checked against a scrolled LVGL render. The extractor keeps the largest layer of a multi-layer shadow and resolves percentage radii (so an avatar is a circle). Touch targets under 30 px get an info note in `TODO.txt` (`--min-touch-target`). A single Material UI screen that uses every component together found two defects between lanes (an app bar title stealing an avatar's text; card and paper leaving transparent buttons on LVGL's default blue), both fixed, and a render-harness heap limit that would have failed CI. Fidelity against Chromium on a real LVGL v9.4.0 render: card 94.7%, divider 95.2%, chip 96.3%, avatar 98.4%, alert 95.0%, badge 97.9% (but visibly clipped, see below), app bar 92.9%, breadcrumbs 94.8%, and the combined Material UI screen 89.5%. See [FEATURES.md](FEATURES.md#components).

Since the original five phases, the project also shipped its **first public npm release** (`@richardmcquiston01/html-to-lvgl`) and MicroPython support (below).

**MicroPython (Phases 0–3, unix port).** The Phase 0 spike proved LVGL's existing `--format xml` output loads **unmodified** on `lv_micropython`'s unix port — no new emitter needed to reach MicroPython at all. README's "Using with MicroPython" section documents `lv.xml_init()` + `lv.xml_component_register_from_data()` usage and the `.bin`-fonts-alongside-XML convention (already the natural output of `--font-map`, no new CLI code). A `validate-micropython-xml` CI job renders every golden XML through the unix port the same way `validate-xml` already does for the C harness, catching two real, documented limitations along the way — both traced to the pinned binding's vendored LVGL still being v9.3.0-era, not to html2lvgl's output. Phase 3 added a `--format py` backend for users who'd rather not carry `LV_USE_XML`: idiomatic `lv.*` calls, verified against a real generated binding (which caught two real API divergences a naive C-to-Python translation would have missed) rather than trusted as designed — see [`spike/micropython/README.md`](spike/micropython/README.md) for the full writeup.

**MicroPython (ESP32 spike, now CI-wired).** `lv_micropython`'s ESP32 port builds against real ESP-IDF with the same `lv_conf.h` patches as the unix port, and the resulting firmware boots and runs the LVGL binding (`import lvgl`, `lv.xml_create()`, ...) under Espressif's own QEMU-Xtensa emulator — real Xtensa-architecture validation, not just x86. QEMU-Xtensa has no display peripheral, so this proves boot-and-execute, not renders-correctly. The `validate-esp32-micropython` CI job now runs this on every PR: GitHub Actions' runners turned out to have unrestricted network access (confirmed by the job's own first real run), so the spike's four workarounds are kept not as network-block fallbacks but as a deliberate, more hermetic build (explicit version pins, a vendored `mdns` component, correct flash padding, and a `pexpect`-based driver replacing the spike's hand-tuned sleep loop) — see [`spike/esp32/README.md`](spike/esp32/README.md) for the full writeup.

## What's next

The next work is **component support**: converting complex web components (Accordion, App Bar, Drawer, Breadcrumbs, Card, Modal, and others) to LVGL. The design is in [COMPONENTS.md](COMPONENTS.md). Phases 8 to 11 below build it in order. Phases 5 to 7 (diagnostics, the plugin seam, the subjects spike, the recognition registry, and the static components) are done and listed above.

The earlier **ESP32 real hardware validation** item stays blocked. The QEMU job proves boot-and-execute on every PR, but a rendered proof needs real hardware, which this project's development environment does not have. Revisit if that access becomes available.

### How the work is split across agents

Each phase has **lanes**. A lane is a set of files that one agent can change without touching another lane's files, so lanes in the same phase run in parallel, each on its own branch or worktree. Steps inside a lane run in order.

Rules for every phase:

- **Interface first.** The first lane of a phase (marked *serial*) lands the shared types and function signatures. The parallel lanes start only after it merges.
- **One owner per file.** If two lanes need the same file, one of them waits, or the shared change moves into the serial lane.
- **Golden tests are the contract.** A lane merges only when `npm test` and the CI jobs pass. Changes to existing golden output need an explanation in the PR.
- **Verify against real LVGL.** Anything that emits XML or C is checked by the existing `validate-xml` and C harness jobs, not only by string comparison.
- **A review agent** reads each phase's combined diff before the phase closes. It looks for gaps between lanes, not style.

### Carry-over from Phase 7: converter fidelity (done)

Delivered in the unreleased changes after 0.5.0: badge overhang, rounded image corners, `rgba()` alpha, transparent buttons, padded text blocks, negative margins, `text-transform`, one-sided borders, touch-target noise, readable Material UI names, and the harness memory error. Still open: mixed font sizes for one CSS size and `font-weight` bold, the empty spacer toolbar, and removing the Phase 7 component workarounds (`blendTranslucentColors`, `transparentTextButtons`, `keepTextPadding`, `withTransparentButtons`), which the converter now makes redundant.

### Phase 8 — Stateful components (done)

Delivered after 0.5.1: the behavior IR (`src/behavior.mjs`), Accordion, Modal and Drawer, output in XML, C, C++ and MicroPython, and one click scenario per component run in CI on all four. Left over: a `lv_layer_top()` variant, chevron rotation, and library XML components in MicroPython.

Goal: components that open and close. Depends on the Phase 5 subject spike.

| Lane | Work | Parallel with |
|---|---|---|
| A (serial) | Disclosure primitive: subject creation, trigger and target binding, and the shared library XML components. XML emitter output for toggle and flag binding. | none, runs first |
| B | C and C++ emitter output for the same behavior, with a small generated helper. | C, D, E |
| C | MicroPython emitter output for the same behavior. Check against the pinned binding. | B, D, E |
| D | Accordion. | B, C, E |
| E | Modal and Drawer (top layer, backdrop, slide animation, dismissal). | B, C, D |

Done when: Accordion, Modal, and Drawer have the same golden behavior in XML, C, C++, and Python, and a click-driven CI test opens and closes each one.

### Phase 9 — Native widget remaps (done)

Delivered after 0.6.0: tabs, bottom navigation, select, menu, snackbar, switch, slider, linear and circular progress, text field, date picker, stepper and pagination, each with an example, goldens in four formats and a real-LVGL render. Left over: indeterminate progress (no `lv_spinner` XML tag), a selected-day marker and Monday-first weeks in the calendar, tab icons, snackbar auto-dismiss, page stepping for pagination, and consistent font sizes for sibling labels (all candidates for Phase 10 or the next fidelity pass).

Goal: ARIA detection for components that already have an LVGL widget. Lanes are independent.

| Lane | Work |
|---|---|
| A | Tabs to `lv_tabview`. Bottom navigation. |
| B | Menu and Select. Snackbar. |
| C | Text field, Switch, Slider, linear and circular progress. |
| D | Date picker to `lv_calendar`. Stepper and Pagination composites. |

Done when: each remap has an example, a golden, and a CI render. Anything that cannot be matched with confidence reports `UNSUPPORTED_WIDGET` instead of guessing.

### Phase 10 — Library and framework plugins (done)

Delivered after 0.7.0, to release as core 0.8.0 and then the two packages: the plugin seam (library `recognizers` wired into every input, precedence rules, `node.framework`, watch-mode reload), `@richardmcquiston01/html-to-lvgl-vue`, `@richardmcquiston01/html-to-lvgl-mui`, URL mode, the npm workspace layout, a documented `exports` map, and per-package tag publishing. Left over: the first publish of the two packages (it needs your `NPM_TOKEN` to cover the new names and a dry run), Angular and server-rendered frameworks through URL mode, and Bootstrap and Vuetify library plugins.

Goal: prove the plugin seam with a second framework and a first library. Published as separate packages.

| Lane | Work | Parallel with |
|---|---|---|
| A | `html-to-lvgl-mui`: Material UI class names and fiber names as extra recognizers on top of ARIA. | B, C |
| B | `html-to-lvgl-vue`: `load`, `components`, `sourceOf` for Vue single-file components. This checks the plugin interface against a second framework. Fix the interface in core first if it does not fit. | A, C |
| C | URL mode: convert a built or running app by URL. Opens the way for Angular and server-rendered frameworks. | A, B |
| D (after B) | Publishing: workspace layout, per-package versioning and the tag-based publish workflow. | none |

Angular is deferred until URL mode exists.

### Phase 11 — Editor groundwork (done)

Delivered after 0.8.0: registry export, IR export and import with a byte-identical round trip, the preview render API behind a `Renderer` interface, and the design doc [EDITOR.md](EDITOR.md). The open question is answered: the preview runs on the LVGL render program first, and an LVGL WebAssembly build is a time-boxed spike afterwards. Left over (none of it blocks the editor any more): file endpoints for IR, name provenance in the IR, and a props-to-IR builder for recognized components in the palette (done for 24, see below). The render `--size` option and the per-widget box dump (for click-to-select) are done, and so are editor milestones M0 to M4: generated TypeScript types, and an editor in `editor/` that views a page, edits widget attributes, removes widgets and saves the edits as the page's sidecar. M3 is done too: dragging and resizing widgets on the canvas, within what the layout allows. M4 is done as well: adding, reordering and deleting widgets, stored as sidecar version 2 operations rather than as an IR switch. The WebAssembly preview spike (M5) is done and passed: LVGL on WebAssembly renders the same pixels as the render program (36 of 36 pages), about 2.5 ms per re-render and about 450 KB gzipped, and the editor now has that `WasmRenderer`: it runs the converter's own IR, sidecar and XML code in the page and draws with LVGL in WebAssembly, falling back to the preview API ([spike/wasm/](spike/wasm/README.md), [EDITOR.md](EDITOR.md#running-the-editor)). Custom fonts are now previewed on both engines (`--preview-api --fonts <dir>`). The editor can be hosted as a static site (`npm run build:static`; the `.wasm` is part of the build). A site with no preview API can download and open the sidecar and open font files, and the editor keeps the page, its edits and the fonts in the browser between visits. The palette can add 24 of the 27 components, with their props (`src/component-builders.mjs`). The editor can also download the page with its edits applied as an IR file (**Export IR**). Left: builders for the three tab-view components (Tabs, App bar with tabs, Bottom navigation), which need the sidecar's `add` to accept native tab-view part tags. See EDITOR.md for the milestone plan.

Goal: not the editor itself. The pieces it needs, ready and tested.

| Lane | Work |
|---|---|
| A | Registry export: dump every component's `props` and `slots` as JSON. |
| B | IR export and import as stable JSON, with a round-trip test. |
| C | Preview server API: render a given IR and return the image, based on `src/preview.mjs`. |
| D | Design doc for the editor UI: scope, tech choice (Vite, per the project preferences), and what the first version can do. |

Open question for this phase: whether the editor runs against the LVGL render program, as watch mode does, or against an LVGL WebAssembly build.

### Cross-cutting, every phase

- Update [FEATURES.md](FEATURES.md) and [CHANGELOG.md](CHANGELOG.md) in the same PR as the feature.
- New examples go under `examples/` and new goldens under `tests/`.
- A minor version bump per phase that changes `src/` behavior.

## Further reading

- [spike/README.md](spike/README.md) — the Phase 0 proof-of-concept, with side-by-side screenshots
- [spike/micropython/README.md](spike/micropython/README.md) — the MicroPython feasibility spike and the `--format py` emitter's verification
- [spike/esp32/README.md](spike/esp32/README.md) — the ESP32 QEMU-Xtensa boot spike, now CI-wired
- [COMPONENTS.md](COMPONENTS.md) — design for complex component support, plugins, and the editor
- [CHANGELOG.md](CHANGELOG.md) — released versions
