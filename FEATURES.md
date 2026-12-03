# Features

[Back to README](./README.md)

| [What Converts](#what-converts) | [Multi-Screen Navigation](#multi-screen-navigation) | [Custom Fonts](#custom-fonts) | [TODO.txt and Diagnostics](#todotxt-and-diagnostics) | [Watch Mode](#watch-mode) | [Annotation Attributes](#annotation-attributes) | [Icons](#icons) | [Components](#components) | [Sidecar Overrides](#sidecar-overrides) | [React Input](#react-input) | [Output Formats](#output-formats) | [Fidelity](#fidelity) |

## What Converts

| HTML and CSS | LVGL |
|---|---|
| `display: flex` (direction, wrap, justify-content, align-items, gap, flex-grow) | LVGL flex layout |
| `display: grid` (tracks, gaps, row and column spans) | LVGL grid layout |
| Block and absolute layout | Exact coordinates from Chromium |
| Two-stop `linear-gradient` | Background color and gradient |
| `box-shadow` | Shadow styles |
| `:hover` and `:active` rules | Pressed-state styles |
| `overflow: auto` or `scroll` | Scrollable containers |
| `button` | `lv_button` with a centered `lv_label` |
| Text elements | `lv_label`, sized with real LVGL font widths |
| `input type=range` | `lv_slider` |
| `input type=checkbox` | `lv_switch` or `lv_checkbox` |
| `input type=text` or `password` | `lv_textarea` |
| `select` | `lv_dropdown` |
| `progress` | `lv_bar` |
| `table` | `lv_table` |
| `img` | `lv_image` and an asset list |
| Colors, borders, radius, padding, opacity, text styles | LVGL style properties |

An optimizer step removes empty wrapper `div` elements, so they never become widgets on the device.

[Back to Top](#features)

## Multi-Screen Navigation

Pass more than one page and each page becomes a `<screen>`. Links such as `<a href="settings.html">` become navigation buttons.

Any other element can navigate too. Add `data-lv-link="settings.html"` to a `<button>`, a clickable card, or any element that is not a link. See [Annotation Attributes](#annotation-attributes).

```xml
<!-- home.xml -->
<screen>
  <view ...>
    <lv_button name="to_settings" width="160" height="34" ...>
      <lv_label align="center" text="Settings" .../>
      <screen_create_event screen="settings" />
    </lv_button>
  </view>
</screen>
```

- The target screen is created when you click, so you do not manage start-up order.
- Links to outside URLs, or to pages you did not convert, stay plain text.
- A `data-lv-link` value that matches no page prints a warning. It is more likely a typo than a real outside link.
- If an element has both `data-lv-link` and `href`, `data-lv-link` wins.
- Load a screen with `lv_xml_create(NULL, "home", NULL)`, then call `lv_screen_load()`.
- In C output, each screen exports `ui_<screen>_create` instead of `ui_create`. Link every screen that the UI can reach into the same program.

[Back to Top](#features)

## Custom Fonts

By default, text uses LVGL's built-in Montserrat font at the closest size. To use your own typeface, map a CSS font family to a font file:

```sh
node src/cli.mjs examples/typography.html -o out/ \
  --font-map "Liberation Sans=/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf" \
  --font-map "Liberation Sans:700=/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
```

- Each family, weight, and size is converted with [`lv_font_conv`](https://github.com/lvgl/lv_font_conv) at the exact pixel size.
- Each font only holds the characters the page uses, so files stay small.
- `@font-face` rules with local `url(...)` files are found for you.
- `Family:700` maps one weight.
- A family with no mapping falls back to Montserrat and prints one warning.

Each font is written twice, into `out/fonts/`:

- `<name>.c` compiles with the generated C code.
- `<name>.bin` loads at run time with `lv_binfont_create()`. The XML path uses this file.

Labels are sized from the real widths of the font that draws them. With the built-in Montserrat fonts, single-line labels placed at absolute coordinates are sized as a group: every label on a page that shares a CSS font size, family, weight and style gets the same LVGL size, so a stepper's "Cart", "Delivery" and "Pay" never split between two sizes. The group uses the nominal size, or one size smaller when at least one label would otherwise be wider than its browser box, and never goes more than one size below nominal. Custom fonts are exact-size and unaffected, as are flex-managed and multi-line labels. The smallest built-in size is montserrat_10, so very small text can still be wider than its box; a custom font or a smaller font fixes that.

Generated C includes `"lvgl.h"`. If your project needs another path, pass `--lv-include lvgl/lvgl.h`.

[Back to Top](#features)

## TODO.txt and Diagnostics

Every problem the converter finds is a coded diagnostic: an unsupported tag, an unknown `data-lv-widget`, a `data-lv-link` with no matching page, `align-items: baseline`, a missing font, an image to register, a component left inline, an icon that became a placeholder, an `aria-controls` that names no element, a sidecar entry that names no widget, or a button or link smaller than 30 px (an info note, see [Components](#components)). After a run, the console prints one summary line, such as `3 warnings. See out/TODO.txt for what to do about them.`

Two files are written to the output directory:

- `TODO.txt` is for people. It is grouped by output file, and each entry gives the code, the widget name, the source location, what happened, and a `Fix:` line. The source location is the element's stable key: `name:save` for `data-lv-name="save"`, `#save` for `id="save"`, or a path such as `body/div[0]/button[1]`.
- `diagnostics.json` is for tools. It holds the same entries as `{ "version": 1, "diagnostics": [...] }`.

Both files are replaced on every run. When a run finds nothing to report, neither file is written and any copy left by an earlier run is deleted.

[Back to Top](#features)

## Watch Mode

The `--watch` option rebuilds each time you save. It serves a preview at `http://localhost:8377`. Use `--port` to change the port.

The preview shows:

- The Chromium page next to the LVGL render.
- A live fidelity score.
- Converter warnings.
- The generated XML.

The LVGL side needs the render program. Run `html2lvgl --build-render` once to build it (see [Render program](#render-program)); `--render-bin` points at another build. Without it, the preview still shows the browser page and the XML.

Watch mode loads input through the same plugin system as a normal run, so `--plugin` and `html2lvgl.config.mjs` plugins work there too. A plugin that fails to load shows its errors in the preview, and the server keeps running.

A broken save shows its error in the page. The server keeps running.

The tool watches the folder that holds the input file, including its subfolders. Changes to files outside that folder do not trigger a rebuild. Keep a React app's files under one folder, or run the command again.

[Back to Top](#features)

## Annotation Attributes

Add these attributes to your HTML when the automatic result needs a nudge. In React, put them on the JSX element.

| Attribute | Effect |
|---|---|
| `data-lv-widget="switch"` | Forces the widget type. Allowed values are `switch`, `checkbox`, `slider`, `bar`, `button`, `label`, `textarea`, `dropdown`, `table`, and `image`. |
| `data-lv-name="pump_enable"` | Sets the widget name. Use it with `lv_obj_get_child_by_name()`. On a button, a link, or a text container, the name goes on the widget itself and its text label gets the name with `_2` added. |
| `data-lv-ignore` | Drops the element and everything inside it. |
| `data-lv-component="Name"` | Marks a component by hand, so plain HTML gets the same reuse that React gets. |
| `data-lv-link="settings.html"` | Turns the element into a button that opens another converted page. It only works when you convert several pages together. |

`examples/annotations.html` shows the first four attributes. `examples/nav/settings.html` shows `data-lv-link` in its "Back to Home" button.

[Back to Top](#features)

## URL Input

Convert a built or running app by URL: `html2lvgl http://localhost:4200/ -o out/`. This is the route for Angular and server-rendered frameworks (Next, Nuxt), and the same extractor and components apply.

- **Inputs:** `http://`, `https://` and `file://`. Several URLs become linked screens, named from the last path segment; `href` and `data-lv-link` values resolve by URL path. Mixing URLs and files is refused.
- **Readiness:** the default waits for `load`, network idle and fonts. `--wait-for <selector>` waits for an element, `--wait-ms <n>` adds a delay, and `--timeout <ms>` (default 30000) bounds the run.
- **Network:** only the given URLs are contacted by the tool; the page's own images and fonts are downloaded next to the output. Everything else the page loads is requested by the browser as for any visitor. `--block-external` aborts requests to other origins for reproducible runs.
- **Safety:** URLs with credentials (`user:pass@`) are refused, and no credentials are stored.
- **Errors:** each failure (DNS, refused connection, timeout, HTTP error, redirect loop, cross-origin redirect, certificate error) names the URL and the fix and exits 1 with no stack trace.
- **Limits:** `--watch` is not supported with URLs. URL inputs ignore plugins' file selection and `<page>.lvgl.json` sidecars (an explicit `--overrides` still applies). A relative font URL inside an external stylesheet in another directory may not resolve; use `--font-map`.

[Back to Top](#features)

## React Input

Give the tool a `.jsx` or `.tsx` file with a default-exported component. The tool bundles it with esbuild and runs it in headless Chromium. It finds each function component by walking the React fiber tree.

Repeated components become reusable LVGL XML components with props:

```xml
<!-- stat_card.xml, made from function StatCard({label, value, unit}) -->
<component>
  <api>
    <prop type="string" name="label" default="311"/>
    ...
  </api>
  <view style_bg_color="0x1c2430" ...>
    <lv_label text="$label" .../>
  </view>
</component>

<!-- panel.xml uses it -->
<stat_card flex_grow="1" width="92" height="78" label="311" label_2="CORE K"/>
```

- Different label text becomes a string prop.
- Different colors become color props.
- Position stays on each instance.
- If instances differ too much, the tool writes them inline and prints a warning.
- C and C++ output stays flat. It works for React input too.

[Back to Top](#features)

## Icons

An icon cannot become a text label, so each one becomes a **placeholder**: an empty `lv_obj` of the icon's size with a 1 px outline, named `icon_<hint>`. The layout stays correct, and each placeholder adds an entry to `TODO.txt` that says what to replace it with.

These are recognized as icons:

- Any `<svg>`.
- Material UI icons (`MuiSvgIcon-root`, or a `data-testid` ending in `Icon`).
- `<i>` or `<span>` with a Material Icons or Material Symbols class, or a Font Awesome (`fa`, `fas`, `far`, `fab`, `fa-<name>`), Bootstrap Icons (`bi`, `bi-<name>`), Boxicons (`bx`, `bx-<name>`) or `icon`/`icon-<name>` class. Class names are matched whole, so `class="fancy"` is not an icon.
- A small square element (up to 48 px) with `aria-hidden="true"`, no text, and an `<svg>` inside.

The name comes from the best hint available: the `data-testid` (`MenuIcon` gives `icon_menu`), then `aria-label`, then the ligature text of a Material icon, then the icon-font class (`fa-home` gives `icon_home`), else `icon`. A second icon with the same hint is `icon_menu_2`, and so on. The name in `TODO.txt` is always the name in the generated file.

To finish the job, replace the `lv_obj` with an `lv_image`, or with an `lv_label` that uses an `LV_SYMBOL_*` or an icon font glyph. You can do that in the generated file, or by adding a [sidecar override](#sidecar-overrides).

[Back to Top](#features)

## Components

Ten common components are recognized by their ARIA role or markup, by Material UI class names, or by a generic library class, and are named and tidied so the generated code is easy to find your way around. An explicit `data-lv-widget="<name>"` always wins. Nothing is dropped: recognition only names the widget and fixes what the plain conversion got wrong.

| Component | Recognized from | What the converter does |
|---|---|---|
| `card` | `MuiCard-root`, or a `card` class | Names it `card` and its parts `card_header`, `card_body`, `card_actions`. Keeps the elevation shadow or the 1 px outline. |
| `paper` | `MuiPaper-root` when it is the only Material UI root | Names it `paper`. A Card, Alert or app bar never matches as a Paper. |
| `divider` | `<hr>`, `role="separator"`, `MuiDivider-root` | A one pixel solid line, horizontal or vertical, named `divider`. A divider with text becomes line, text, line. |
| `chip` | `MuiChip-root` | Keeps the pill shape, the label, an avatar and a delete icon (an icon placeholder). |
| `avatar` | `MuiAvatar-root` | Circles use `style_radius="32767"`; rounded and square avatars keep their radius; initials are centered. |
| `badge` | `MuiBadge-root`, or a small `badge` class | Keeps the anchor's size and names the pinned count or dot. |
| `alert` | `role="alert"`, a boxed `role="status"`, `MuiAlert-root`, an `alert` class | Reads severity and variant; the icon becomes a placeholder; message and action keep their row. |
| `appbar` | `role="banner"`, a page-level `<header>`, `MuiAppBar-root` | Names it `appbar`. A `fixed` or `sticky` bar stays put while the page scrolls (see below). |
| `toolbar` | `role="toolbar"`, `MuiToolbar-root` | Names it `toolbar`; keeps Material UI's empty spacer so content stays below a fixed bar. |
| `breadcrumbs` | `<nav aria-label="breadcrumb">`, `MuiBreadcrumbs-root`, a `breadcrumb` list | A row of labels and link buttons; the current page is not clickable. |

### Stateful components

| Component | Recognized from | What the converter does |
|---|---|---|
| `accordion` | A button with `aria-expanded` and `aria-controls`, `MuiAccordion-root`, an `accordion` class | One subject per item; the header toggles it and the body binds `hidden`. Starts open or closed from `aria-expanded`. Items are independent and siblings below reflow. |
| `modal` | `role="dialog"` or `alertdialog`, `MuiDialog-root`, `MuiModal-root` | A full-screen floating overlay as the last child of the screen with a dim backdrop and a centered dialog. Buttons inside close it; the opener opens it. |
| `drawer` | A dialog docked to a screen edge, `MuiDrawer-root` | A scrim plus a panel parked off-screen and slid in and out by a timeline. Left, right, top and bottom work. |

Output is written in XML (with a generated `globals.xml`), C, C++ and MicroPython. Library XML components are not available in MicroPython. The API for adding more stateful components is documented at the top of `src/behavior.mjs`.

### Native widget remaps

These components already have an LVGL widget, so the converter emits the widget instead of boxes. The first frame comes from ARIA and the DOM. Anything that cannot be matched with confidence keeps the plain boxes and reports `UNSUPPORTED_WIDGET`.

| Component | Recognized from | LVGL widget and notes |
|---|---|---|
| `tabs` | `role="tablist"` with `tab` and `tabpanel`, `MuiTabs-root` | `lv_tabview`. Open tab from `aria-selected`; bar on any of four sides; switching is native. Tab icons are dropped. |
| `appbar-tabs` | A `tablist` inside an AppBar (`MuiAppBar-root`, `role="banner"`, a page-level `<header>`) whose `tabpanel` elements are outside it | The AppBar stays an ordinary box, pinned if fixed. Tab buttons set an LVGL subject, the open tab has a checked look, and each panel hides unless it is open. Icons are kept. A scrollable strip is clipped, and unmounted panels show nothing. |
| `bottom-navigation` | `MuiBottomNavigation-root`, a bottom-pinned `nav` of 3 to 5 icon-over-label actions | `lv_tabview` with the bar at the bottom. Selected action from `aria-current`; `data-lv-link` still navigates. |
| `select` | `<select>`, `role="combobox"` with a listbox, `MuiSelect-root` | `lv_dropdown` with options and selected index from the DOM. A closed Material UI Select needs `keepMounted`. |
| `menu` | An opener with `aria-haspopup`, `role="menu"`, `MuiMenu-root` | An opener plus a floating popup bound to a subject (the behavior IR). A press outside closes it. |
| `snackbar` | A floating `role="status"` or `role="alert"`, `MuiSnackbar-root` | A floating bar at its measured position; its buttons dismiss it. No auto-dismiss. |
| `switch` | `role="switch"`, `MuiSwitch-root` | `lv_switch`, checked state from `aria-checked`. |
| `slider` | `role="slider"`, `MuiSlider-root` | `lv_slider`; two thumbs become a range slider. Marks and step are not reproduced. |
| `progress` | `role="progressbar"`, `MuiLinearProgress-root`, `MuiCircularProgress-root` | `lv_bar` or `lv_arc`. Indeterminate progress is static and reported. |
| `textfield` | A labelled text input or textarea, `role="textbox"`, `MuiTextField-root` | `lv_textarea` with the page's border; `aria-invalid` gives a red border; a floating label is static. |
| `date-picker` | `role="grid"` of day cells, `MuiDateCalendar-root` | `lv_calendar` with the shown month and one marked day. |
| `stepper` | `MuiStepper-root`, a list with `aria-current="step"` | Numbered circles and connectors, horizontal or vertical. |
| `pagination` | A pagination `nav`, `MuiPagination-root`, Bootstrap `.pagination` | Page buttons; the current page loses its link; arrows and ellipsis become text. |

In MicroPython XML output the pinned binding reads calendar attributes differently, so use `--format py` for a date picker.

**Pinned app bars.** A recognized app bar with `position: fixed` or `sticky` is emitted with `floating="true"` (XML), `LV_OBJ_FLAG_FLOATING` (C and C++) or `set_flag(lv.obj.FLAG.FLOATING, True)` (Python). LVGL does not scroll a floating object with its parent. The bar is also moved last among its siblings, because LVGL paints later siblings on top.

**Elevation and radius.** A multi-layer `box-shadow` (Material UI elevation) keeps its largest layer, since LVGL has one shadow per object. A percentage `border-radius` resolves against the box, so `50%` on an avatar is a circle.

**Touch targets.** These pressable elements smaller than 30 px in width or height get an info note in `TODO.txt` with their size and a fix: `<button>`, `<select>`, `<textarea>`, `<a href>`, `<input>` of type checkbox, radio, range, button or submit, anything with `data-lv-link`, `data-lv-widget` switch, checkbox or slider, and elements with the role button, link, checkbox, radio, switch, slider, tab, menuitem or option. Text-style inputs (`type="text"`, `password`, and so on) are not checked, so a quiet report is not a guarantee about them. Hidden elements and targets inside another target are skipped. Change the minimum with `--min-touch-target <px>`; `0` turns the check off. It never changes the generated output.

**Known limits.**
- A badge that overhangs its anchor is clipped by LVGL until the converter emits an overflow setting for it.
- A photo avatar keeps square corners until the converter emits `style_clip_corner`.
- CSS-drawn parts (`::before` and `::after`, such as Bootstrap's breadcrumb `/`) are invisible to the extractor and are not reproduced. Use a real separator element.
- A breadcrumb trail wider than the screen is clipped at the right edge, not collapsed to an ellipsis as Material UI does.
- Translucent `rgba()` colors, `text-transform`, negative margins, and left and right borders are not fully handled by the base converter. Card, paper, chip, alert and the app bar work around the first few for their own parts.

[Back to Top](#features)

## Editor Groundwork

These are the pieces a visual editor needs, and the first, read-only version of the editor itself (`editor/`: a widget tree, the LVGL render, click-to-select, a properties panel; see [Running the editor](EDITOR.md#running-the-editor)). Editing is not built yet; [EDITOR.md](EDITOR.md) is the design, including what the first version can and cannot do.

| Command | What it gives an editor |
|---|---|
| `html2lvgl --export-registry [file\|-] [--plugin ...]` | The palette and property panel data: each component's `props`, `slots` and `signals`, with its source (`core` or the plugin). Deterministic JSON, checked against `src/schemas/registry-export.schema.json`. |
| `html2lvgl <page> --export-ir <file\|dir\|->` | The converted widget tree as stable JSON (`irVersion` 1): tag, attributes, children, meta, plus subjects, timelines and assets. Names are unique per page. Schema in `tests/golden-editor/ir.schema.json`. |
| `html2lvgl --from-ir <file.json> -o out --format xml,c,cpp,py` | Runs only the emitters on an IR file, with no browser. Output is byte-identical to converting the page directly. A `<page>.lvgl.json` sidecar still applies. |
| `html2lvgl --preview-api [--port 8787] [--render-bin <path>] [--workspace <dir>] [--fonts <dir>]` | A local server: `POST /render` (IR in, PNG out; an optional `sidecar` is applied first), `POST /ir/validate`, `GET /registry`, `GET /health`, with `--workspace` `GET` and `PUT /sidecar/<name>` to load and save `<dir>/<name>.lvgl.json`, and with `--fonts` the converted `<key>.bin` fonts in that directory are drawn by the render program and served by `GET /fonts` and `GET /fonts/<key>`. |

The preview API is built to be safe to run next to a browser editor. It binds to 127.0.0.1, answers only localhost origins (add more with `--allow-origin`), checks the Host header, caps the request body at 2 MiB, accepts IR JSON only (never a file path), and rejects an IR whose image or font attributes name a file on disk. Rendering has a 30 second timeout, a concurrency limit, a bounded queue and a result cache. Errors are JSON with a stable `code`.

Rendering goes through a `Renderer` interface (`src/render-api.mjs`), so another renderer, such as an LVGL WebAssembly build, can replace the native render program later. The render program is found with `--render-bin`, then `$HTML2LVGL_RENDER_BIN`, then `spike/build/render`, then the cache `--build-render` fills. `POST /render` accepts any size from 1 to 4096 (default: the IR root's width and height).

`POST /render` also takes `sidecar`, the same `{ "version": 1, "nodes": {...} }` a `<page>.lvgl.json` holds. It is validated (`invalid_sidecar`, 422, lists every problem) and applied to the IR exactly as `--from-ir` applies the file, so a preview with a sidecar shows the XML the converter would generate. The file-reference check runs after the sidecar is applied, so an override cannot name a host file. `PUT /sidecar/<name>` is the only endpoint that writes to disk: the name is the IR's name (letters, digits, `_` and `-`), the file is only ever `<name>.lvgl.json` directly in the workspace, a link or directory in its place is refused, a document is validated before anything is written, and the file is replaced atomically. Like every endpoint it answers loopback hosts and localhost origins only and needs `Content-Type: application/json`. Without `--workspace` the endpoint answers 501 and says how to turn it on.

The render response also lists where every named widget ended up, for a canvas editor: `POST /render?format=json` returns `boxes`, an array of `{ name, x, y, width, height, depth, hidden }` in tree order, limited to widgets whose name is an IR node's name. `hitTest(boxes, x, y)` (exported from `src/render-api.mjs`) returns the deepest visible box under a point. A render program built before this release returns `boxes: null`; run `html2lvgl --build-render --rebuild` to update it.

### Render program

The render program turns LVGL XML into a picture; `--watch` and `--preview-api` use it. A binary is specific to one operating system and CPU, so the npm package ships its C sources (`spike/render/`, about 14 kB) instead, and you build it once on your machine:

```bash
html2lvgl --build-render            # clones LVGL v9.4.0, runs CMake; progress goes to stderr, stdout is only the binary's path
html2lvgl --build-render --lvgl-dir ~/src/lvgl   # use your own v9.4.0 checkout, no clone
html2lvgl --build-render --rebuild  # build again even if one exists
```

It needs `git` (unless you pass `--lvgl-dir`), `cmake` and a C compiler, and takes about a minute. The result is installed under `$HTML2LVGL_CACHE_DIR`, else `$XDG_CACHE_HOME/html2lvgl`, else `~/.cache/html2lvgl`, in a folder named for the LVGL version, and is found automatically afterwards. Each failure names the missing tool or the step that failed.

[Back to Top](#features)

## Sidecar Overrides

A **sidecar** file changes the generated UI without editing your HTML, and the changes survive the next conversion. Put `<page>.lvgl.json` next to the page (for `home.html`, that is `home.lvgl.json`), or pass `--overrides <file>` for one page.

```json
{
  "version": 1,
  "nodes": {
    "save": { "attrs": { "width": 120, "style_bg_color": "0xff0000", "text": null } },
    "debug_panel": { "remove": true }
  }
}
```

- Each key under `nodes` is a widget's **name**.
- `attrs` sets or replaces an attribute. A `null` value removes it. Values can be strings, numbers, or booleans.
- `remove: true` deletes the widget and everything inside it.
- The widget's `name` cannot be overridden.
- Overrides apply to the generated widget tree, so XML, C, C++ and Python output all change the same way.

### Adding and moving widgets (version 2)

A sidecar can also add widgets and move them to another place. These go in a `structure` list, and a sidecar that has one must say `"version": 2`:

```json
{
  "version": 2,
  "structure": [
    { "op": "add",  "name": "note", "tag": "lv_label", "parent": "card", "index": 2, "attrs": { "text": "Hi" } },
    { "op": "move", "name": "start", "parent": "actions", "index": 0 }
  ],
  "nodes": { "note": { "attrs": { "style_text_color": "0xff0000" } } }
}
```

- `parent` is the **name** of the widget that holds it, or `null` for the page. `index` is the place among the parent's children, counting from 0. For a move, the widget is taken out of its old place first, so the index counts the list without it. An index past the end means the end.
- The operations apply **in order**, each to the tree the ones before it produced, and **before** `nodes`. So an override in `nodes` can restyle or remove a widget that `structure` added.
- A new widget needs a `name` that no widget has, an LVGL `tag` (`lv_obj`, `lv_label`, `lv_button`, `lv_bar`, `lv_slider`, `lv_switch`, ...) and optional `attrs`. Only the page, `lv_obj` and `lv_button` can hold other widgets.
- A sidecar with no `structure` stays `"version": 1`, so older converters keep reading it. An older converter refuses a version 2 file with a message instead of ignoring the operations.
- An operation that cannot apply is skipped and reported (`OVERRIDE_STRUCTURE_INVALID` in `TODO.txt`) with the reason (no widget by that name, a parent that cannot hold widgets, a move into the widget's own subtree, a name already taken), and the rest still apply. A widget that moves by index can land one place off when siblings are added to or removed from the HTML, so put `data-lv-name` on the widgets an operation names.

The [editor](EDITOR.md#running-the-editor) writes these for you.

Names come from `data-lv-name`, then `id`, then the class. Use **`data-lv-name`** for anything an override targets. A name you set stays the same when you edit the page. A class-derived name with a number on the end (`card_2`) can move when you add, remove or reorder siblings, and the override would land on a different widget.

A problem with the file is reported in `TODO.txt` and conversion carries on. An unreadable or wrong-version file is ignored (version 1 and 2 are known). A name that matches no widget lists the closest names that do exist, so a typo is easy to fix.

[Back to Top](#features)

## Plugins

Framework support and library support are plugins. React is built in; others can be added.

- **Flag:** `--plugin <package-or-path>`, repeatable. A path starts with `.` or `/`; anything else is a package resolved from the working directory.
- **Config file:** `html2lvgl.config.mjs` next to the input, or in the working directory: `export default { plugins: ['./my-plugin.mjs', otherPlugin] }`.
- **Selection:** by input file extension (`.jsx` and `.tsx` pick the built-in React plugin; the Vue package claims `.vue`). Plain `.html` needs no plugin. Plugins from `--plugin` win over the config file, which wins over the built-in.
- **Bad plugins:** every plugin is validated. An invalid one prints each problem and is skipped; the run continues.
- **Library plugins** add `recognizers` (component definitions) that join recognition for every input, plain HTML and URLs included. Core definitions are offered first, then plugins in load order; the highest score wins, exact ties are reported as `RECOGNIZER_AMBIGUOUS`, and `data-lv-widget` always wins. A plugin definition named like a core one is rejected unless it sets `override: true`. An invalid recognizer is reported as `PLUGIN_RECOGNIZER_REJECTED` and the plugin's other recognizers still load. `--watch` reloads plugins when a plugin or config file changes.
- **Framework data:** a library plugin that sets `wantsFrameworkData` receives `node.framework` (`componentName` and a `chain` of component names, innermost first), so it can recognize components whose class names are hashed or renamed. It is off unless a plugin asks, and the React plugin fills it.

### Packages

| Package | Kind | What it adds |
|---|---|---|
| `@richardmcquiston01/html-to-lvgl-vue` | Framework | `.vue` single-file components: compiled with `@vue/compiler-sfc`, bundled with esbuild, mounted with `createApp`. Reused components become shared XML components, and `TODO.txt` names the `.vue` file and line. No SCSS or Less, `<style module>`, or `v-bind()` in CSS. |
| `@richardmcquiston01/html-to-lvgl-mui` | Library | Material UI recognizers found by rendering real `@mui/material`: Checkbox, FormControlLabel, Radio, Rating, Material icons as LVGL symbols, and Button naming and pressed color. They match by React component name, so they survive a renamed class prefix. Core keeps all `Mui*-root` class matching. |

Both live under `packages/` and are versioned separately from the core.

The plugin contract is in `src/plugin.mjs`, with the design in [COMPONENTS.md](COMPONENTS.md#plugins).

[Back to Top](#features)

## Output Formats

The `--format` option takes a comma-separated list: `xml`, `c`, `cpp`, `py`. The word `both` means `xml,c`.

- **XML** is the default. It targets the LVGL 9.4 `lv_xml` runtime and the LVGL Editor tools.
- **C** writes `ui_<name>.c` and `ui_<name>.h`. The code exports `lv_obj_t * ui_create(lv_obj_t * parent)`. It needs no XML runtime and works on any LVGL 9.x.
- **C++** writes `ui_<name>.cpp` and `ui_<name>.hpp` with the same code. The header uses `extern "C"` so the file links with the font files from `lv_font_conv`. Compile those font and image files as C, whatever `--format` you pick.
- **MicroPython** writes `ui_<name>.py` with plain `lv.*` calls. See [MICROPYTHON.md](./MICROPYTHON.md).

All four formats come from the same widget tree. XML, C, and C++ renders match pixel for pixel. The Python format targets an older LVGL inside the pinned MicroPython binding.

[Back to Top](#features)

## Fidelity

This command scores a conversion by comparing pixels:

```sh
node scripts/fidelity.mjs <web.png> <lvgl.png|bmp>
```

The current examples score 79 to 94 percent. Most of the gap is font smoothing.

CSS `font-size` maps to the built-in Montserrat sizes using real glyph widths from LVGL (`npm run metrics` rebuilds them). Labels do not clip or wrap by surprise. To skip the approximation, supply the real typeface. See [Custom Fonts](#custom-fonts).

[Back to Top](#features)

---

[Back to README](./README.md)
