#!/usr/bin/env node
/**
 * M5 spike: run the in-process WebAssembly renderer in a real browser and draw
 * its output to a canvas.
 *
 *   node spike/wasm/browser-check.mjs --build <build dir with lvgl_preview.js and .wasm>
 *
 * Set E2E_CHROMIUM to a Chromium executable when Playwright's own is not installed.
 * Exits 0 when the page renders to the canvas with the expected colours and a
 * re-render takes under 100 ms.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { argv, env, exit } from 'node:process';
import { createRequire } from 'node:module';

const repo = resolve(import.meta.dirname, '..', '..');
const buildIndex = argv.indexOf('--build');
if (buildIndex < 0 || buildIndex + 1 >= argv.length) {
  console.error('usage: node spike/wasm/browser-check.mjs --build <dir>');
  exit(2);
}
const buildDirectory = resolve(argv[buildIndex + 1]);
const { chromium } = createRequire(join(repo, 'package.json'))('playwright');

const pageXml = readFileSync(join(repo, 'tests', 'golden', 'dashboard.xml'), 'utf8');
const html = `<!doctype html><meta charset="utf-8"><canvas id="c" width="320" height="240"></canvas>
<script type="module">
  import createLvglPreview from '/lvgl_preview.js';
  const lvgl = await createLvglPreview();
  const render = lvgl.cwrap('render_page', 'number', ['number', 'number', 'number', 'number', 'number']);
  const pixels = lvgl.cwrap('pixels', 'number', []);
  const withString = (text, use) => { const p = lvgl.stringToNewUTF8(text); try { return use(p); } finally { lvgl._free(p); } };
  window.draw = (xml) => {
    const started = performance.now();
    const status = withString('dashboard', (n) => withString(xml, (x) => withString('', (c) => render(n, x, 320, 240, c))));
    const milliseconds = performance.now() - started;
    if (status !== 0) return { ok: false };
    const rgba = new Uint8ClampedArray(lvgl.HEAPU8.buffer, pixels(), 320 * 240 * 4).slice();
    document.getElementById('c').getContext('2d').putImageData(new ImageData(rgba, 320, 240), 0, 0);
    return { ok: true, milliseconds };
  };
  window.ready = true;
</script>`;

const server = createServer((request, response) => {
  if (request.url === '/') { response.setHeader('content-type', 'text/html'); response.end(html); return; }
  if (request.url === '/favicon.ico') { response.statusCode = 204; response.end(); return; }
  try {
    const file = request.url === '/lvgl_preview.js' ? 'lvgl_preview.js' : request.url === '/lvgl_preview.wasm' ? 'lvgl_preview.wasm' : null;
    if (file === null) { response.statusCode = 404; response.end(); return; }
    response.setHeader('content-type', file.endsWith('.js') ? 'text/javascript' : 'application/wasm');
    response.end(readFileSync(join(buildDirectory, file)));
  } catch (error) { response.statusCode = 500; response.end(String(error)); }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());

const browser = await chromium.launch(env.E2E_CHROMIUM ? { executablePath: env.E2E_CHROMIUM } : {});
let exitCode = 1;
try {
  const page = await browser.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.ready === true, null, { timeout: 15000 });
  const first = await page.evaluate((xml) => window.draw(xml), pageXml);
  const colours = await page.evaluate(() => {
    const context = document.getElementById('c').getContext('2d');
    const distinct = new Set();
    const data = context.getImageData(0, 0, 320, 240).data;
    for (let i = 0; i < data.length; i += 4) distinct.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return distinct.size;
  });
  const times = [];
  for (let i = 0; i < 50; i += 1) {
    const edited = pageXml.replace(/style_bg_color="0x[0-9a-f]{6}"/, `style_bg_color="0x${(0x100000 + i * 1000).toString(16).padStart(6, '0')}"`);
    const result = await page.evaluate((xml) => window.draw(xml), edited);
    if (!result.ok) { problems.push('a re-render failed'); break; }
    times.push(result.milliseconds);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)] ?? Infinity;
  const passed = first.ok && colours > 3 && median < 100 && problems.length === 0;
  console.log(`${passed ? 'ok  ' : 'FAIL'} browser: the dashboard drew ${colours} distinct colours on a canvas; re-render median ${median.toFixed(1)} ms over ${times.length} (limit 100 ms)${problems.length ? `; problems: ${problems.join(' | ')}` : ''}`);
  exitCode = passed ? 0 : 1;
} finally {
  await browser.close();
  server.close();
}
exit(exitCode);
