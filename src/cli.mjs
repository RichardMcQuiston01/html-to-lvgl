#!/usr/bin/env node
/**
 * html2lvgl — convert an HTML page into LVGL XML.
 *
 *   html2lvgl input.html [--size 320x240] [-o out/] [--name page]
 *             [--screenshot] [--debug]
 *
 * Renders the page in headless Chromium at the target resolution, extracts
 * layout + styles, and emits LVGL XML (v9.4 lv_xml runtime syntax) plus an
 * asset manifest. --screenshot saves the browser reference image;
 * --debug also writes the extracted UI tree JSON.
 */
import { parseArgs } from 'node:util';
import { mkdirSync, writeFileSync, copyFileSync, existsSync, rmSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { extractPage } from './extract.mjs';
import { loadPlugins, selectPlugin, extractWithPlugin, registryFor, frameworkDataWanted } from './plugin-loader.mjs';
import { convert, pageXml as renderPageXml } from './convert.mjs';
import { withoutHidden, defaultRegistry } from './recognize.mjs';
import { componentize } from './componentize.mjs';
import { applySidecar, sidecarFor } from './overrides.mjs';
import { emitC, emitCpp } from './emit-c.mjs';
import { emitPy } from './emit-py.mjs';
import { globalsXml } from './behavior.mjs';
import { planFonts, buildFonts, fontDiagnostics } from './fonts-build.mjs';
import { exportRegistry, stringifyRegistryExport } from './registry-export.mjs';
import { createDiagnostics, formatTodo, formatJson, formatSummary } from './diagnostics.mjs';
import { builtinFonts, customFonts } from './fonts.mjs';
import { exportIr, writeIrFile, runFromIr } from './ir.mjs';
import { isUrlInput, urlScreenName, extractUrl, parseInputUrl, downloadAsset, localizeFontFaces, UrlInputError, DEFAULT_TIMEOUT_MS } from './url-input.mjs';

// `--export-registry` takes an optional file; with none (last argument, or
// followed by another option) it writes to stdout, the same as `-`.
const cliArgs = process.argv.slice(2);
const exportAt = cliArgs.indexOf('--export-registry');
if (exportAt >= 0 && (cliArgs[exportAt + 1] === undefined || cliArgs[exportAt + 1].startsWith('--'))) cliArgs.splice(exportAt + 1, 0, '-');

const { values: opts, positionals } = parseArgs({
  args: cliArgs,
  allowPositionals: true,
  options: {
    'export-registry': { type: 'string' },
    'preview-api': { type: 'boolean', default: false },
    'build-render': { type: 'boolean', default: false },
    workspace: { type: 'string' },
    fonts: { type: 'string' },
    'lvgl-dir': { type: 'string' },
    rebuild: { type: 'boolean', default: false },
    'allow-origin': { type: 'string', multiple: true, default: [] },
    size: { type: 'string', default: '320x240' },
    output: { type: 'string', short: 'o', default: '.' },
    name: { type: 'string' },
    format: { type: 'string', short: 'f', default: 'xml' },
    screenshot: { type: 'boolean', default: false },
    debug: { type: 'boolean', default: false },
    'font-map': { type: 'string', multiple: true, default: [] },
    'lv-include': { type: 'string', default: 'lvgl.h' },
    watch: { type: 'boolean', short: 'w', default: false },
    port: { type: 'string', default: '8377' },
    'render-bin': { type: 'string' },
    plugin: { type: 'string', multiple: true, default: [] },
    overrides: { type: 'string' },
    'export-ir': { type: 'string' },
    'from-ir': { type: 'string', multiple: true, default: [] },
    'min-touch-target': { type: 'string', default: '30' },
    'wait-for': { type: 'string' },
    'wait-ms': { type: 'string' },
    timeout: { type: 'string' },
    'block-external': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
    version: { type: 'boolean', short: 'v', default: false },
  },
});

if (opts.version) {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  console.log(pkg.version);
  process.exit(0);
}

// Editor palette data: needs no input page. Plugins (--plugin, config file)
// are loaded exactly as for a conversion, so their components are included.
if (opts['export-registry'] !== undefined) {
  const { plugins } = await loadPlugins({ specs: opts.plugin });
  const text = stringifyRegistryExport(exportRegistry(registryFor(plugins), { plugins }));
  if (opts['export-registry'] === '-') process.stdout.write(text);
  else {
    writeFileSync(opts['export-registry'], text);
    console.error(`wrote ${opts['export-registry']}`);
  }
  process.exit(0);
}

// Build the native render program from the shipped sources (needs git, cmake
// and a C compiler), so --preview-api and --watch can draw LVGL output.
if (opts['build-render']) {
  const { buildRenderProgram, RenderBuildError } = await import('./render-build.mjs');
  try {
    const result = buildRenderProgram({
      lvglDir: opts['lvgl-dir'],
      force: opts.rebuild,
      log: (msg) => console.error(msg),
    });
    console.log(result.binary);
    process.exit(0);
  } catch (err) {
    if (!(err instanceof RenderBuildError)) throw err;
    console.error(`--build-render failed (${err.code}): ${err.message}`);
    process.exit(1);
  }
}

// Editor preview server: takes IR over HTTP, needs no input page.
if (opts['preview-api']) {
  const { startPreviewApi, createRenderProgramRenderer, findRenderBinary } = await import('./render-api.mjs');
  const port = cliArgs.includes('--port') ? Number(opts.port) : 8787;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`invalid --port "${opts.port}"`);
    process.exit(1);
  }
  const { plugins } = await loadPlugins({ specs: opts.plugin });
  let workspace;
  if (opts.workspace !== undefined) {
    const { checkWorkspace } = await import('./sidecar-store.mjs');
    const checked = checkWorkspace(opts.workspace);
    if (!checked.ok) {
      console.error(`--workspace: ${checked.message}`);
      process.exit(1);
    }
    workspace = checked.path;
  }
  // The directory of converted fonts (<key>.bin) that pages in the editor may use.
  let fontsDir;
  if (opts.fonts !== undefined) {
    const { checkFontsDir } = await import('./fonts-dir.mjs');
    const checked = checkFontsDir(opts.fonts);
    if (!checked.ok) {
      console.error(`--fonts: ${checked.message}`);
      process.exit(1);
    }
    fontsDir = checked.path;
  }
  const api = await startPreviewApi({
    port,
    workspace,
    fontsDir,
    renderer: createRenderProgramRenderer({ binary: opts['render-bin'], fontsDir }),
    allowedOrigins: opts['allow-origin'],
    registry: exportRegistry(registryFor(plugins), { plugins }),
  });
  console.log(`preview API at ${api.url}  (POST /render, POST /ir/validate, GET /registry, GET /health${workspace ? ', GET and PUT /sidecar/<name>' : ''}${fontsDir ? ', GET /fonts' : ''})`);
  if (fontsDir) console.log(`custom fonts are read from ${fontsDir} (<key>.bin, the name a page's XML uses)`);
  console.log(workspace ? `sidecars are read from and saved to ${workspace}` : 'saving is off: add --workspace <dir> to let the editor save <name>.lvgl.json sidecars');
  if (!findRenderBinary({ binary: opts['render-bin'] })) {
    console.log('no render program found: /render answers 503 until you run html2lvgl --build-render (or pass --render-bin or set HTML2LVGL_RENDER_BIN)');
  }
  await new Promise(() => {}); // the server keeps the process alive; nothing below applies
}

if (opts.help || (positionals.length === 0 && opts['from-ir'].length === 0)) {
  console.error(
    'usage: html2lvgl <input.html|input.jsx> [more-pages.html ...]\n' +
    '                 [--size WxH] [-o outdir] [--name component]\n' +
    '                 [--format xml|c|cpp|py|both] [--screenshot] [--debug]\n' +
    '                 [--font-map "Family=path.ttf"] ...\n' +
    '                 [--plugin <package-or-path>] ...\n' +
    '                 [--overrides <file.lvgl.json>]\n' +
    '                 [--export-ir <file.json|dir|->] [--from-ir <file.json>] ...\n' +
    '                 [--min-touch-target <px>] [--version]\n' +
    '                 [--wait-for <selector>] [--wait-ms <n>] [--timeout <ms>]\n' +
    '                 [--block-external]   (URL inputs)\n' +
    '                 [--watch [--port 8377] [--render-bin path]]\n' +
    '       html2lvgl --build-render [--lvgl-dir <lvgl-9.4.0 checkout>] [--rebuild]\n' +
    '       html2lvgl --preview-api [--port 8787] [--render-bin path] [--workspace <dir>] [--fonts <dir>] [--allow-origin <origin>] [--plugin ...]\n' +
    '       html2lvgl --export-registry [file|-] [--plugin <package-or-path>] ...\n' +
    '\n' +
    'Passing several pages converts each into a <screen>, and links between\n' +
    'them (<a href="other.html">) become navigation buttons.\n' +
    '\n' +
    'An http(s):// or file:// URL can be given instead of a file: the page is\n' +
    'loaded in headless Chromium (waiting for load and network idle, or for\n' +
    '--wait-for <selector> and/or --wait-ms <n> extra), then converted exactly\n' +
    'like a file. Use it for built or served Angular, Next and Nuxt apps.\n' +
    '--timeout (default 30000 ms) bounds loading. The page makes whatever\n' +
    'requests it normally would; --block-external aborts requests to other\n' +
    'origins for reproducible, offline-friendly runs. Links between several\n' +
    'URLs resolve by URL path. --watch does not accept URLs.\n' +
    '\n' +
    '--format accepts a comma-separated list (e.g. "xml,cpp"); "both" is a\n' +
    'shorthand for "xml,c". "c" emits ui_<name>.c/.h; "cpp" emits the same\n' +
    'code as ui_<name>.cpp/.hpp for a project that only compiles C++. "py"\n' +
    'emits ui_<name>.py — idiomatic MicroPython (lv.* calls), taking\n' +
    'converted fonts/images at runtime as ui_create()\'s "fonts"/"images"\n' +
    'dict arguments since Python has no compile-time linkage (see README).\n' +
    '\n' +
    '--plugin loads an input plugin (repeatable), chosen by file extension.\n' +
    'html2lvgl.config.mjs next to the input or in the working directory\n' +
    'can list plugins too: export default { plugins: [...] }. React (.jsx,\n' +
    '.tsx) is built in.\n' +
    '\n' +
    '--overrides applies a sidecar of per-widget changes (attribute values,\n' +
    'removed nodes) without editing the HTML. <input>.lvgl.json next to a\n' +
    'page is picked up automatically; --overrides names one explicitly (single\n' +
    'page only). Target widgets by name, ideally via data-lv-name.\n' +
    '\n' +
    '--export-ir also writes the editor IR (stable JSON of the converted widget\n' +
    'tree): to a file for one page, into a directory as <page>.ir.json for\n' +
    'several, or to stdout with "-" (progress messages then go to stderr).\n' +
    '--from-ir <file.json> (repeatable) runs only the emitters on an IR file, no\n' +
    'browser and no page needed; it applies <page>.lvgl.json next to the IR (or\n' +
    '--overrides) and honors --format and -o. Fonts and images are not rebuilt.\n' +
    '\n' +
    '--min-touch-target reports buttons, links, inputs and other pressable\n' +
    'elements smaller than <px> (default 30) in TODO.txt as TOUCH_TARGET_SMALL\n' +
    'notes. 0 turns the check off.\n' +
    '\n' +
    '--font-map points a CSS family at a font file, which is converted with\n' +
    'lv_font_conv at the exact sizes the page uses. @font-face sources are\n' +
    'picked up automatically. Unmapped families fall back to Montserrat.'
  );
  process.exit(opts.help ? 0 : 1);
}
// "both" is a back-compat alias for "xml,c"; otherwise a comma-separated
// list of xml/c/cpp lets one run emit e.g. both C and C++ output at once.
const VALID_FORMATS = new Set(['xml', 'c', 'cpp', 'py']);
const formats = new Set(
  opts.format.split(',').map((f) => f.trim()).flatMap((f) => (f === 'both' ? ['xml', 'c'] : [f])),
);
for (const f of formats) {
  if (!VALID_FORMATS.has(f)) {
    console.error(`invalid --format "${opts.format}" (expected xml, c, cpp, py, or both, comma-separated)`);
    process.exit(1);
  }
}

if (opts['from-ir'].length) {
  // Emitters only: no browser, fonts or page involved (see src/ir.mjs).
  if (positionals.length) {
    console.error('--from-ir takes IR files instead of pages; drop the page arguments');
    process.exit(1);
  }
  try {
    runFromIr({ files: opts['from-ir'], output: opts.output, formats, lvInclude: opts['lv-include'], overrides: opts.overrides });
  } catch (err) {
    console.error(`error: ${err.message}`);
    process.exit(1);
  }
  process.exit(0);
}

const exportIrTo = opts['export-ir'];
// For one page, --export-ir accepts a file (ir/page.json) or a directory (an
// existing one, or any path ending in a separator): a directory gets
// <name>.ir.json inside it, the same as for several pages.
const exportIrIsDir = Boolean(exportIrTo) && exportIrTo !== '-'
  && (/[\\/]$/.test(exportIrTo) || (existsSync(exportIrTo) && statSync(exportIrTo).isDirectory()));
if (exportIrTo === '-') {
  if (positionals.length > 1) {
    console.error('--export-ir - writes one IR document to stdout; use a directory for several pages');
    process.exit(1);
  }
  // stdout carries only the IR; the usual progress lines move to stderr
  console.log = console.error;
}

const m = opts.size.match(/^(\d+)x(\d+)$/);
if (!m) {
  console.error(`invalid --size "${opts.size}" (expected e.g. 320x240)`);
  process.exit(1);
}
const [width, height] = [Number(m[1]), Number(m[2])];

if (!/^\d+$/.test(opts['min-touch-target'])) {
  console.error(`invalid --min-touch-target "${opts['min-touch-target']}" (expected a non-negative whole number of pixels; 0 turns the check off)`);
  process.exit(1);
}
const minTouchTarget = Number(opts['min-touch-target']);

const screenName = (p) => isUrlInput(p) ? urlScreenName(p) : basename(p).replace(/\.[a-z]+$/i, '').replace(/[^a-z0-9_]/gi, '_').toLowerCase();

// Distinct files can still derive the same screen name (home-page.html and
// home_page.html both give home_page), which would silently overwrite output.
const screenNames = positionals.map(screenName);
const duplicates = screenNames.filter((n, i) => screenNames.indexOf(n) !== i);
if (duplicates.length) {
  console.error(`input pages must have unique names; "${duplicates[0]}" is derived from more than one file`);
  process.exit(1);
}

// Several inputs means a multi-screen UI: every page becomes a <screen> and
// links between them resolve to navigation events.
const screenMode = positionals.length > 1;
const screens = screenMode ? new Set(screenNames) : null;
if (screenMode && opts.name) {
  console.error('--name applies to a single page; drop it when converting several screens');
  process.exit(1);
}

const input = positionals[0];
// screenName() already sanitizes derived filenames into valid identifiers;
// an explicit --name bypassed that entirely, so e.g. --name my-page produced
// invalid C/C++ identifiers (ui_my-page, UI_MY-PAGE_H). Route both through
// the same sanitizer so the XML output name and the C/C++ unit/guard/symbol
// all agree on one valid slug.
const name = screenName(opts.name ?? input);

mkdirSync(opts.output, { recursive: true });

const reactMode = /\.(jsx|tsx)$/i.test(input);

// --font-map "Family=path.ttf", or "Family:700=path-bold.ttf" for one weight
const fontMap = {};
for (const spec of opts['font-map']) {
  const at = spec.indexOf('=');
  if (at < 1) {
    console.error(`invalid --font-map "${spec}" (expected "Family=path.ttf")`);
    process.exit(1);
  }
  fontMap[spec.slice(0, at).trim()] = spec.slice(at + 1).trim();
}

/** Core components plus plugin recognizers; set by buildAll() before any page converts. */
let registry = defaultRegistry;

if (opts.overrides && screenMode) {
  console.error('--overrides applies to a single page; several screens each use their own <page>.lvgl.json');
  process.exit(1);
}

// URL input: validate everything up front so a typo fails before a browser starts.
const urlMode = positionals.some(isUrlInput);
let urlTimeoutMs = DEFAULT_TIMEOUT_MS;
let urlWaitMs = 0;
if (urlMode) {
  if (!positionals.every(isUrlInput)) {
    console.error('inputs must be all URLs or all files; do not mix http(s):// or file:// URLs with file paths');
    process.exit(1);
  }
  try {
    for (const p of positionals) parseInputUrl(p);
  } catch (err) {
    console.error(`error: ${err.message}`);
    process.exit(1);
  }
  if (opts.watch) {
    console.error('--watch does not support URLs (re-run the command to re-fetch, or serve the app with its own dev server and convert once)');
    process.exit(1);
  }
  for (const [flag, val] of [['timeout', opts.timeout], ['wait-ms', opts['wait-ms']]]) {
    if (val !== undefined && !/^\d+$/.test(val)) {
      console.error(`invalid --${flag} "${val}" (expected a non-negative whole number of milliseconds)`);
      process.exit(1);
    }
  }
  if (opts.timeout !== undefined) urlTimeoutMs = Number(opts.timeout);
  if (opts['wait-ms'] !== undefined) urlWaitMs = Number(opts['wait-ms']);
} else if (opts['wait-for'] || opts['wait-ms'] || opts.timeout || opts['block-external']) {
  console.error('--wait-for, --wait-ms, --timeout and --block-external only apply to URL inputs (http://, https://, file://)');
  process.exit(1);
}

if (opts.watch && screenMode) {
  console.error('--watch previews a single page at a time');
  process.exit(1);
}

if (opts.watch) {
  // Watch mode owns the build loop: it rebuilds on save and serves a live
  // side-by-side preview until interrupted.
  const { startPreview } = await import('./preview.mjs');
  const port = Number(opts.port);
  // 0 is valid: it asks the OS for a free port, which startPreview reports back
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`invalid --port "${opts.port}"`);
    process.exit(1);
  }
  await startPreview(input, {
    width,
    height,
    name,
    plugins: opts.plugin,
    overrides: opts.overrides,
    outputDir: opts.output,
    port,
    renderBin: opts['render-bin'],
    fontMap,
    lvInclude: opts['lv-include'],
    minTouchTarget,
  });
  // Server and watcher keep the process alive.
} else {
  await buildAll();
}

async function buildAll() {
  // Invalid plugins print every error line and are skipped, never fatal.
  const { plugins } = await loadPlugins({ specs: opts.plugin, inputs: urlMode ? [] : positionals });
  // Library-plugin recognizers apply to every input, plain HTML and URLs included.
  registry = registryFor(plugins);
  // Extract every page before touching fonts: a font used differently by two
  // screens (e.g. a heading on one, body text on the other) needs the union
  // of both screens' glyphs in one shared file, not whichever screen's
  // buildFonts() call happened to run last silently overwriting the other's.
  const pages = [];
  for (const page of positionals) {
    const pageName = screenMode ? screenName(page) : name;
    const pageReactMode = /\.(jsx|tsx)$/i.test(page);
    const extractOptions = {
      width,
      height,
      screenshotPath: opts.screenshot ? join(opts.output, `${pageName}_web.png`) : undefined,
      // Only asked for when a plugin's recognizers read node.framework.
      frameworkData: frameworkDataWanted(plugins) || undefined,
    };
    // Plain .html (or anything no plugin claims) keeps the extractPage path.
    const plugin = urlMode ? null : selectPlugin(plugins, page);
    let tree;
    if (urlMode) {
      // A served page is already rendered output: no plugin applies.
      try {
        tree = await extractUrl(page, {
          ...extractOptions,
          waitFor: opts['wait-for'],
          waitMs: urlWaitMs,
          timeoutMs: urlTimeoutMs,
          blockExternal: opts['block-external'],
        });
      } catch (err) {
        if (!(err instanceof UrlInputError)) throw err;
        console.error(`error: ${err.message}`);
        process.exit(1);
      }
    } else if (plugin) {
      const r = await extractWithPlugin(plugin, page, extractOptions);
      if (!r.ok) {
        console.error(r.error);
        process.exit(1);
      }
      tree = r.tree;
    } else {
      tree = await extractPage(page, extractOptions);
    }
    if (!tree) {
      console.error(`extraction produced no visible content for ${page}`);
      process.exit(1);
    }
    if (opts.debug) writeFileSync(join(opts.output, `${pageName}.json`), JSON.stringify(withoutHidden(tree), null, 2));
    pages.push({ input: page, name: pageName, reactMode: pageReactMode, tree });
  }

  // Merge font plans by lookupKey (exact family/weight/italic/size identity)
  // so a shared font's artifact carries every glyph any screen needs.
  const mergedPlan = new Map();
  for (const { tree } of pages) {
    for (const entry of planFonts(tree)) {
      const existing = mergedPlan.get(entry.lookupKey);
      if (existing) for (const ch of entry.chars) existing.chars.add(ch);
      else mergedPlan.set(entry.lookupKey, entry);
    }
  }
  // A multi-screen UI's pages conventionally live together; @font-face
  // sources and relative-URL resolution use the first page's, which is
  // exact for the common single-directory case and a documented limit
  // otherwise (screens in different directories should share --font-map).
  if (urlMode) {
    // buildFonts only reads local files: fetch the page's @font-face files.
    await localizeFontFaces(pages[0].tree, pages[0].input, join(opts.output, 'fonts-src'), urlFetchOptions());
  }
  const { built, unresolved } = await buildFonts([...mergedPlan.values()], join(opts.output, 'fonts'), {
    fontMap,
    faces: pages[0]?.tree.fontFaces ?? [],
    baseDir: dirname(pages[0]?.input ?? '.'),
    lvInclude: opts['lv-include'],
  });
  const fonts = built.length ? customFonts(built) : builtinFonts();
  const diagnostics = createDiagnostics();
  for (const d of fontDiagnostics(unresolved)) diagnostics.add(d);

  // Subjects declared by every page's interactive components. Names carry the
  // page name, so one globals.xml serves a multi-screen run.
  const subjects = [];
  for (const page of pages) diagnostics.merge(await emitPage(page, fonts, subjects));
  const globals = formats.has('xml') ? globalsXml(subjects) : null;
  const globalsPath = join(opts.output, 'globals.xml');
  if (!globals) {
    // Only a file this tool would have written: leave a hand-written one alone
    // unless it is ours (starts with the generated <globals><subjects> shape).
    if (formats.has('xml') && existsSync(globalsPath) && /^<globals>\n  <subjects>\n    <int /.test(readFileSync(globalsPath, 'utf8'))) rmSync(globalsPath);
  } else {
    writeFileSync(globalsPath, globals);
    console.log(`wrote ${globalsPath} (register it as the "globals" component before creating screens)`);
  }

  writeDiagnostics(diagnostics.list());
}

function urlFetchOptions() {
  return { blockExternal: opts['block-external'], timeoutMs: urlTimeoutMs };
}

/**
 * Write TODO.txt and diagnostics.json next to the generated files, or remove
 * the ones a previous run left behind when this run found nothing to report.
 * Then print the short console summary.
 */
function writeDiagnostics(entries) {
  const todoPath = join(opts.output, 'TODO.txt');
  const jsonPath = join(opts.output, 'diagnostics.json');
  const todo = formatTodo(entries);
  if (todo) {
    writeFileSync(todoPath, todo);
    writeFileSync(jsonPath, formatJson(entries));
  } else {
    rmSync(todoPath, { force: true });
    rmSync(jsonPath, { force: true });
  }
  for (const line of formatSummary(entries, { todoPath })) console.warn(line);
}

async function emitPage({ input, name, tree }, fonts, subjects = []) {
  const converted = convert(tree, { name, screens, screenMode, fonts, minTouchTarget, registry });
  const { diagnostics, assets, collapsed } = converted;
  subjects.push(...converted.subjects);
  if (exportIrTo) {
    // Before the sidecar: the IR is the converter's output and the sidecar stays a separate layer.
    const ir = exportIr(converted, { screenMode });
    if (exportIrTo === '-') process.stdout.write(`${JSON.stringify(ir, null, 2)}\n`);
    else writeIrFile(ir, screenMode || exportIrIsDir ? join(exportIrTo, `${name}.ir.json`) : exportIrTo);
  }
  let { xml, view } = converted;
  const written = [];

  // Sidecar overrides edit the shared view tree before any emitter runs (and
  // before componentize, so component definitions see them too). Without a
  // sidecar the view and the pre-rendered xml are used untouched.
  const sidecar = opts.overrides ?? sidecarFor(input);
  const applied = applySidecar(view, { path: sidecar, explicit: Boolean(opts.overrides), diagnostics });
  if (applied.applied) {
    view = applied.view;
    xml = renderPageXml(view, { screenMode, animations: converted.animations });
  }

  if (formats.has('xml')) {
    let pageXml = xml;
    // Split component boundaries (React fiber-walk stamps, or manual
    // data-lv-component on plain HTML) into reusable LVGL XML components.
    // componentize() is a no-op when the view carries no boundaries, so this
    // runs unconditionally rather than only for reactMode input.
    const { view: pageView, components } = componentize(view, { diagnostics });
    if (components.size) {
      pageXml = renderPageXml(pageView, { screenMode, animations: converted.animations });
      // Both write to <name>.xml; writing the page after its components
      // would silently overwrite a same-named component's definition.
      // Common in practice: name derives from the filename, cname from the
      // React function name (Panel in panel.jsx). Checked as a preflight
      // pass, before any component is written, so a collision on a later
      // component can't leave earlier ones written to disk.
      for (const cname of components.keys()) {
        if (cname === name) {
          console.error(`component "${cname}" collides with the page name; pass --name to rename the page`);
          process.exit(1);
        }
      }
      for (const [cname, cxml] of components) {
        const cPath = join(opts.output, `${cname}.xml`);
        writeFileSync(cPath, cxml);
        written.push(cPath);
      }
    }
    const xmlPath = join(opts.output, `${name}.xml`);
    writeFileSync(xmlPath, pageXml);
    written.push(xmlPath);
  }
  // Each screen needs its own entry point; a single page keeps ui_create.
  const symbol = screenMode ? `ui_${name}_create` : 'ui_create';
  if (formats.has('c')) {
    const { c, h, unit } = emitC(view, { name, symbol, lvInclude: opts['lv-include'], subjects: converted.subjects });
    writeFileSync(join(opts.output, `${unit}.c`), c);
    writeFileSync(join(opts.output, `${unit}.h`), h);
    written.push(join(opts.output, `${unit}.c`), join(opts.output, `${unit}.h`));
  }
  if (formats.has('cpp')) {
    const { c, h, unit } = emitCpp(view, { name, symbol, lvInclude: opts['lv-include'], subjects: converted.subjects });
    writeFileSync(join(opts.output, `${unit}.cpp`), c);
    writeFileSync(join(opts.output, `${unit}.hpp`), h);
    written.push(join(opts.output, `${unit}.cpp`), join(opts.output, `${unit}.hpp`));
  }
  if (formats.has('py')) {
    const { py, unit } = emitPy(view, { name, symbol });
    writeFileSync(join(opts.output, `${unit}.py`), py);
    written.push(join(opts.output, `${unit}.py`));
  }

  const assetDir = join(opts.output, 'assets');
  for (const asset of assets) {
    if (urlMode) {
      // Served images are downloaded where the file flow would copy them.
      const r = await downloadAsset(asset.src, input, assetDir, urlFetchOptions());
      if (!r.path && r.reason !== 'inline') console.warn(`warning: could not download image ${asset.src}: ${r.reason}`);
      continue;
    }
    const from = resolve(dirname(input), asset.src);
    if (existsSync(from)) {
      mkdirSync(assetDir, { recursive: true });
      copyFileSync(from, join(assetDir, basename(asset.src)));
    }
  }

  console.log(`wrote ${written.join(', ')}`);
  if (collapsed > 0) console.log(`optimizer: collapsed ${collapsed} inert wrapper${collapsed === 1 ? '' : 's'}`);
  if (assets.length) console.log(`assets: ${assets.map((a) => a.src).join(', ')} -> ${assetDir}/`);

  // Point each entry at the file it concerns. Component problems belong to
  // the component's own file; everything else to the page's main output.
  const pageFile = formats.has('xml') ? `${name}.xml` : basename(written[0] ?? `${name}.xml`);
  return {
    list: () => diagnostics.list().map((d) => ({
      ...d,
      source: { file: input, ...d.source },
      output: {
        file: d.code.startsWith('COMPONENT_') && d.output?.widget ? `${d.output.widget}.xml` : pageFile,
        ...d.output,
      },
    })),
  };
}
