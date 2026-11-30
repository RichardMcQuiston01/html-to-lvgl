#!/usr/bin/env node
/**
 * M5 spike: exercise the in-process WebAssembly renderer (api.c) under Node.
 *
 *   node spike/wasm/bench.mjs --module <build/lvgl_preview.js> --native <build/render> --font <font.bin>
 *
 * It checks, against the criteria in EDITOR.md:
 *   fidelity   every golden page rendered through the API equals the native render program's pixels
 *   frame time re-render after a one-attribute edit, 100 times, on a 52-widget page
 *   assets     a font .bin and a PNG loaded from memory, and a component XML
 *   boxes      the widget rectangles equal the native program's --boxes output
 * and exits 0 only when all of them hold (the frame-time limit is 100 ms, median).
 */
import { spawnSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { argv, exit } from 'node:process';
import { pathToFileURL } from 'node:url';

const repo = resolve(import.meta.dirname, '..', '..');
const FRAME_TIME_LIMIT_MS = 100;
const RERENDERS = 100;

/** @param {string} flag @returns {string} */
function requiredOption(flag) {
  const index = argv.indexOf(flag);
  if (index < 0 || index + 1 >= argv.length) {
    console.error(`missing ${flag}\nusage: node spike/wasm/bench.mjs --module <lvgl_preview.js> --native <render> --font <font.bin>`);
    exit(2);
  }
  return resolve(argv[index + 1]);
}

const modulePath = requiredOption('--module');
const nativeBinary = requiredOption('--native');
const fontPath = requiredOption('--font');

const { default: createLvglPreview } = await import(pathToFileURL(modulePath).href);
const lvgl = await createLvglPreview();

/** Pass a JS string into the module's memory; the caller frees it. */
const withString = (text, use) => {
  const pointer = lvgl.stringToNewUTF8(text);
  try { return use(pointer); } finally { lvgl._free(pointer); }
};
const withBytes = (bytes, use) => {
  const pointer = lvgl._malloc(bytes.length);
  lvgl.HEAPU8.set(bytes, pointer);
  try { return use(pointer); } finally { lvgl._free(pointer); }
};

const api = {
  stageComponent: lvgl.cwrap('stage_component', 'number', ['number', 'number']),
  stageFont: lvgl.cwrap('stage_font', 'number', ['number', 'number', 'number']),
  stageImage: lvgl.cwrap('stage_image', 'number', ['number', 'number', 'number']),
  render: lvgl.cwrap('render_page', 'number', ['number', 'number', 'number', 'number', 'number']),
  pixels: lvgl.cwrap('pixels', 'number', []),
  boxes: lvgl.cwrap('boxes_json', 'number', []),
  error: lvgl.cwrap('last_error', 'number', []),
  heapUsed: lvgl.cwrap('heap_used', 'number', []),
};

/** Stage a component, font or image. */
const stageComponent = (name, xml) => withString(name, (n) => withString(xml, (x) => api.stageComponent(n, x)));
const stageFont = (name, bytes) => withString(name, (n) => withBytes(bytes, (b) => api.stageFont(n, b, bytes.length)));
const stageImage = (name, bytes) => withString(name, (n) => withBytes(bytes, (b) => api.stageImage(n, b, bytes.length)));

/**
 * Render a page. Returns the RGBA pixels (a copy), the boxes, and the time the
 * call took.
 * @returns {{ ok: true, rgba: Uint8Array, boxes: any, milliseconds: number } | { ok: false, message: string }}
 */
function renderPage(name, xml, width = 320, height = 240, click = '') {
  const started = performance.now();
  const status = withString(name, (n) => withString(xml, (x) => withString(click, (c) => api.render(n, x, width, height, c))));
  const milliseconds = performance.now() - started;
  if (status !== 0) return { ok: false, message: lvgl.UTF8ToString(api.error()) };
  const rgba = lvgl.HEAPU8.slice(api.pixels(), api.pixels() + width * height * 4);
  return { ok: true, rgba, boxes: JSON.parse(lvgl.UTF8ToString(api.boxes())), milliseconds };
}

/** A 24-bit BMP's pixels as RGBA (the native program's output). */
function readBmp(path) {
  const bytes = readFileSync(path);
  const width = bytes.readInt32LE(18);
  const height = bytes.readInt32LE(22);
  const rowBytes = Math.floor((width * 3 + 3) / 4) * 4;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const source = 54 + (height - 1 - y) * rowBytes;
    for (let x = 0; x < width; x += 1) {
      const to = (y * width + x) * 4;
      rgba[to] = bytes[source + x * 3 + 2];
      rgba[to + 1] = bytes[source + x * 3 + 1];
      rgba[to + 2] = bytes[source + x * 3];
      rgba[to + 3] = 255;
    }
  }
  return rgba;
}

const work = mkdtempSync(join(tmpdir(), 'wasm-bench-'));
const results = [];
const check = (name, ok, detail) => {
  results.push(ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
};

try {
  // --- Fidelity through the API ------------------------------------------------------------
  /** @type {{ name: string, page: string, siblings: string[], click?: string }[]} */
  const cases = [];
  const golden = join(repo, 'tests', 'golden');
  for (const file of readdirSync(golden).filter((f) => f.endsWith('.xml')).sort()) cases.push({ name: `golden/${file}`, page: join(golden, file), siblings: [] });
  const react = join(repo, 'tests', 'golden-react');
  for (const dir of readdirSync(react).sort()) {
    const folder = join(react, dir);
    if (!statSync(folder).isDirectory()) continue;
    cases.push({ name: `golden-react/${dir}`, page: join(folder, `${dir}.xml`), siblings: readdirSync(folder).filter((f) => f !== `${dir}.xml` && f.endsWith('.xml')).sort().map((f) => join(folder, f)) });
  }
  const nav = join(repo, 'tests', 'golden-nav');
  const screens = readdirSync(nav).filter((f) => f.endsWith('.xml')).sort();
  for (const file of screens) cases.push({ name: `golden-nav/${file}`, page: join(nav, file), siblings: screens.filter((f) => f !== file).map((f) => join(nav, f)) });
  cases.push({ name: 'golden-nav/home.xml --click', page: join(nav, 'home.xml'), siblings: [join(nav, 'settings.xml')], click: 'to_settings' });

  let identical = 0;
  const differing = [];
  for (const testCase of cases) {
    const nativeOut = join(work, 'native.bmp');
    const native = spawnSync(nativeBinary, [testCase.page, nativeOut, ...testCase.siblings, ...(testCase.click ? [`--click=${testCase.click}`] : [])], { encoding: 'utf8' });
    if (native.status !== 0) { differing.push(`${testCase.name}: native failed: ${native.stderr}`); continue; }
    for (const sibling of testCase.siblings) stageComponent(sibling.split('/').pop().replace(/\.xml$/, ''), readFileSync(sibling, 'utf8'));
    const page = testCase.page.split('/').pop().replace(/\.xml$/, '');
    const wasm = renderPage(page, readFileSync(testCase.page, 'utf8'), 320, 240, testCase.click ?? '');
    if (!wasm.ok) { differing.push(`${testCase.name}: ${wasm.message}`); continue; }
    const expected = readBmp(nativeOut);
    let mismatched = 0;
    for (let i = 0; i < expected.length; i += 1) if (expected[i] !== wasm.rgba[i]) mismatched += 1;
    if (mismatched === 0) identical += 1;
    else differing.push(`${testCase.name}: ${mismatched} bytes differ`);
  }
  check('fidelity: every golden page through the API equals the native render', identical === cases.length, `${identical} of ${cases.length} identical${differing.length ? `; ${differing.join('; ')}` : ''}`);

  // --- Size changes in one instance ----------------------------------------------------------
  const sizeProblems = [];
  for (const [width, height] of [[480, 320], [320, 240], [200, 400]]) {
    for (const file of ['dashboard.xml', 'material_ui.xml']) {
      const nativeOut = join(work, 'size.bmp');
      const native = spawnSync(nativeBinary, [join(golden, file), nativeOut, `--size=${width}x${height}`], { encoding: 'utf8' });
      const wasm = renderPage(file.replace(/\.xml$/, ''), readFileSync(join(golden, file), 'utf8'), width, height);
      if (native.status !== 0 || !wasm.ok) { sizeProblems.push(`${file} at ${width}x${height}: ${native.status !== 0 ? native.stderr : wasm.message}`); continue; }
      const expected = readBmp(nativeOut);
      let mismatched = 0;
      for (let i = 0; i < expected.length; i += 1) if (expected[i] !== wasm.rgba[i]) mismatched += 1;
      if (mismatched !== 0) sizeProblems.push(`${file} at ${width}x${height}: ${mismatched} bytes differ`);
    }
  }
  check('sizes: one instance renders at 480x320, back at 320x240 and at 200x400, equal to the native --size output', sizeProblems.length === 0, sizeProblems.join('; ') || '6 renders identical');

  // --- Frame time ---------------------------------------------------------------------------
  const heavy = readFileSync(join(golden, 'material_ui.xml'), 'utf8');
  const widgetCount = (heavy.match(/<lv_/g) ?? []).length;
  renderPage('material_ui', heavy); // warm-up
  const heapBefore = api.heapUsed();
  const times = [];
  const colors = ['0xfafafa', '0xeeeeee', '0xdddddd', '0xcccccc'];
  for (let i = 0; i < RERENDERS; i += 1) {
    const edited = heavy.replace('style_bg_color="0xfafafa"', `style_bg_color="${colors[i % colors.length]}"`);
    const result = renderPage('material_ui', edited);
    if (!result.ok) { times.length = 0; console.log(`FAIL re-render ${i}: ${result.message}`); break; }
    times.push(result.milliseconds);
  }
  const heapAfter = api.heapUsed();
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)] ?? Infinity;
  const p95 = times[Math.floor(times.length * 0.95)] ?? Infinity;
  check(`frame time: re-render after a one-attribute edit on a ${widgetCount}-widget page`, median < FRAME_TIME_LIMIT_MS, `median ${median.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${(times.at(-1) ?? Infinity).toFixed(1)} ms over ${times.length} renders; limit ${FRAME_TIME_LIMIT_MS} ms`);

  check('memory: LVGL heap use does not grow over repeated renders', heapAfter - heapBefore <= 1024, `${heapBefore} bytes before, ${heapAfter} after ${times.length} renders`);

  // --- Boxes ---------------------------------------------------------------------------------
  const nativeBoxesPath = join(work, 'boxes.json');
  spawnSync(nativeBinary, [join(golden, 'dashboard.xml'), join(work, 'b.bmp'), `--boxes=${nativeBoxesPath}`]);
  const nativeBoxes = JSON.parse(readFileSync(nativeBoxesPath, 'utf8'));
  const dashboard = renderPage('dashboard', readFileSync(join(golden, 'dashboard.xml'), 'utf8'));
  check('boxes: the widget rectangles equal the native --boxes output', dashboard.ok && JSON.stringify(dashboard.boxes) === JSON.stringify(nativeBoxes), `${nativeBoxes.boxes.length} named widgets`);

  // --- Assets and components from memory -----------------------------------------------------
  const font = new Uint8Array(readFileSync(fontPath));
  const png = checkerPng(16, 16, [220, 20, 60], [30, 144, 255]);
  const fontStatus = stageFont('liberation_bold_28', font);
  const imageStatus = stageImage('logo', png);
  const componentStatus = stageComponent('badge_box', '<component><view width="60" height="30" style_bg_color="0x00aa00" style_border_width="0" style_radius="0" /></component>');
  const page = `<component><view width="320" height="240" style_bg_color="0xffffff" style_pad_all="0" style_border_width="0" scrollable="false">
    <lv_image name="logo_image" src="logo" x="10" y="10" />
    <lv_label name="title" x="10" y="60" text="Hello" style_text_font="liberation_bold_28" style_text_color="0x000000" />
    <badge_box name="inside_component" x="200" y="150" />
  </view></component>`;
  const withAssets = renderPage('assets_page', page);
  const withoutFont = renderPage('assets_page', page.replace('liberation_bold_28', 'montserrat_28'));
  const pixelAt = (picture, x, y) => Array.from(picture.rgba.slice((y * 320 + x) * 4, (y * 320 + x) * 4 + 3));
  const imageOk = withAssets.ok && pixelAt(withAssets, 11, 11).join() === '220,20,60' && pixelAt(withAssets, 15, 11).join() === '30,144,255';
  const componentOk = withAssets.ok && pixelAt(withAssets, 230, 165).join() === '0,170,0';
  let fontDiffers = false;
  if (withAssets.ok && withoutFont.ok) for (let i = 0; i < withAssets.rgba.length; i += 1) if (withAssets.rgba[i] !== withoutFont.rgba[i]) { fontDiffers = true; break; }
  check('assets: a font .bin from memory is used by the page', fontStatus === 0 && withAssets.ok && fontDiffers, withAssets.ok ? `${font.length}-byte font, ${fontDiffers ? 'text differs from Montserrat' : 'text identical to Montserrat'}` : withAssets.message);
  check('assets: a PNG from memory is drawn', imageStatus === 0 && imageOk, withAssets.ok ? `pixel (11,11) is ${pixelAt(withAssets, 11, 11)}, (15,11) is ${pixelAt(withAssets, 15, 11)}` : withAssets.message);
  check('xml runtime: a component XML registered from memory renders', componentStatus === 0 && componentOk, withAssets.ok ? `pixel (230,165) is ${pixelAt(withAssets, 230, 165)}` : withAssets.message);

  // --- Errors are reported, not fatal -------------------------------------------------------
  const broken = renderPage('broken', '<component><view><lv_nonexistent_widget /></view></component>');
  const afterBroken = renderPage('assets_page', page);
  check('errors: a page with an unknown widget does not stop the instance', afterBroken.ok, broken.ok ? 'LVGL ignored the unknown widget (it logs, and does not fail)' : `reported: ${broken.message}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log(`\n${results.filter(Boolean).length} of ${results.length} checks pass`);
exit(results.every(Boolean) ? 0 : 1);

/** A small RGBA PNG of two colours in 4x4 checks, written with Node's zlib. */
function checkerPng(width, height, first, second) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x += 1) {
      const color = (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? first : second;
      raw.set([...color, 255], y * (width * 4 + 1) + 1 + x * 4);
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
