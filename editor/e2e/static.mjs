/**
 * Static-hosting test: the built editor served by a plain static file server,
 * from a sub-path, with no preview API anywhere, in headless Chromium.
 *
 *   node e2e/static.mjs [--dist <dir>] [--prefix /tools/editor/] [--no-api-requests]
 *
 * It needs a built editor with the WebAssembly renderer (`npm run build:wasm`,
 * then `npm run build`), Playwright with Chromium in the repo root, and nothing
 * else: no preview API, no render program, no proxy. That is the point. The
 * server below does what a minimal host does: files by path, `application/wasm`
 * for `.wasm`, a 404 page for everything else (so `/api/...` is a 404).
 *
 * --no-api-requests asserts the page never asks for `/api/` at all, which is what
 * a build made with VITE_PREVIEW_API=off promises; without it, the one request
 * allowed is the preview API probe (`/api/health`).
 *
 * E2E_CHROMIUM=<path> uses that browser binary instead of Playwright's own.
 */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { argv } from 'node:process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const here = dirname(fileURLToPath(import.meta.url));
const editorRoot = resolve(here, '..');
const repoRoot = resolve(editorRoot, '..');
const { chromium } = createRequire(import.meta.url)(join(repoRoot, 'node_modules', 'playwright'));

/** @param {string} flag @returns {string | null} */
function option(flag) {
  const index = argv.indexOf(flag);
  return index >= 0 && index + 1 < argv.length ? (argv[index + 1] ?? null) : null;
}
const dist = resolve(option('--dist') ?? join(editorRoot, 'dist'));
const prefix = `/${(option('--prefix') ?? '/tools/editor/').replace(/^\/+|\/+$/g, '')}/`;
const noApiRequests = argv.includes('--no-api-requests');

if (!existsSync(join(dist, 'index.html'))) {
  console.error(`static e2e: ${join(dist, 'index.html')} does not exist; run \`npm run build\` first`);
  process.exit(1);
}

// The site: dist copied under the prefix, served by the smallest static server that would work.
const siteRoot = mkdtempSync(join(tmpdir(), 'editor-static-'));
cpSync(dist, join(siteRoot, ...prefix.split('/').filter(Boolean)), { recursive: true });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url ?? '/', 'http://host').pathname);
  let file = join(siteRoot, path);
  if (!file.startsWith(siteRoot)) {
    response.writeHead(403);
    return response.end();
  }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) {
    response.writeHead(404, { 'Content-Type': 'text/html' });
    return response.end('<h1>404 Not Found</h1>');
  }
  response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
  response.end(readFileSync(file));
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
const pageUrl = `http://127.0.0.1:${port}${prefix}`;

let failed = false;
const step = async (label, fn) => {
  try {
    await fn();
    console.log(`ok   ${label}`);
  } catch (err) {
    failed = true;
    console.log(`FAIL ${label}\n     ${err instanceof Error ? err.message : String(err)}`);
  }
};

let browser;
try {
  browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {});
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
  /** @type {{ url: string, status: number, type: string }[]} */
  const responses = [];
  /** @type {string[]} */
  const pageErrors = [];
  page.on('response', (response) => responses.push({ url: new URL(response.url()).pathname, status: response.status(), type: response.headers()['content-type'] ?? '' }));
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(pageUrl);

  const canvas = page.getByTestId('canvas');

  await step(`the editor loads from ${prefix}, a sub-path of a plain static host, and draws with WebAssembly`, async () => {
    await page.locator('[data-testid="engine-badge"][data-engine="wasm"][data-usable="true"]').waitFor({ timeout: 20000 });
    await canvas.locator('img').waitFor({ timeout: 20000 });
    assert.ok(await canvas.locator('img').evaluate((img) => img.naturalWidth > 0), 'the picture did not load');
    assert.equal(await page.getByTestId('tree-row-card').count(), 1, 'the tree lists the example page');
  });

  await step('the WebAssembly renderer is a content-hashed asset served with the application/wasm type', async () => {
    const wasm = responses.filter((r) => r.url.endsWith('.wasm'));
    assert.equal(wasm.length, 1, `expected one .wasm request, saw ${JSON.stringify(wasm)}`);
    const [served] = wasm;
    assert.equal(served?.status, 200);
    assert.equal(served?.type, 'application/wasm');
    assert.ok(served?.url.startsWith(`${prefix}assets/`), `served from ${served?.url}, not under ${prefix}assets/`);
    assert.match(served?.url ?? '', /-[A-Za-z0-9_-]{6,}\.wasm$/, 'no content hash in the name');
  });

  await step('with no preview API nothing is reported as an error, and the editor says why saving is off', async () => {
    await page.getByText('Preview API: offline').waitFor({ timeout: 5000 });
    for (const kind of ['render', 'load', 'save', 'fonts']) {
      assert.equal(await page.getByTestId(`${kind}-failure`).count(), 0, `a ${kind} failure is shown`);
    }
    assert.equal(await page.getByTestId('save').isDisabled(), true);
    assert.match((await page.getByTestId('save').getAttribute('title')) ?? '', /Saving is off/);
    assert.match((await page.getByTestId('api-state').getAttribute('title')) ?? '', /No preview API is answering/);
  });

  await step(noApiRequests ? 'the page never asks for the preview API (built with VITE_PREVIEW_API=off)' : 'the only request to the preview API is the one probe for it', async () => {
    const api = responses.filter((r) => r.url.includes('/api/')).map((r) => r.url);
    assert.deepEqual(api, noApiRequests ? [] : [`/api/health`], `requests to the preview API: ${JSON.stringify(api)}`);
  });

  await step('editing re-renders in the browser: a taller card is drawn', async () => {
    await page.getByTestId('tree-row-card').click();
    const input = page.getByTestId('attr-height');
    assert.equal(await input.inputValue(), '64');
    await input.fill('90');
    await input.press('Enter');
    await page.waitForFunction(() => /×90$/.test(document.querySelector('[data-testid=properties-box]')?.textContent ?? ''), null, { timeout: 15000 });
    assert.equal(await page.getByTestId('edit-count').innerText(), '1 edit · unsaved');
  });

  await step('an IR file opens and is drawn: its own background colour shows in the picture', async () => {
    const ir = JSON.parse(readFileSync(join(repoRoot, 'tests', 'golden-editor', 'ir_dashboard.json'), 'utf8'));
    ir.name = 'static_page';
    ir.view.attrs.style_bg_color = '0x123456';
    const file = join(siteRoot, 'static_page.json');
    writeFileSync(file, JSON.stringify(ir));
    // The editor asks before it replaces a page that has unsaved edits (the step above made one); accept.
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByTestId('file-input').setInputFiles(file);
    await page.getByTestId('file-name').filter({ hasText: 'static_page.json' }).waitFor({ timeout: 5000 });
    // The bottom-left pixel is page background; wait for the picture to be the one with the new colour.
    await page.waitForFunction(async () => {
      const img = document.querySelector('[data-testid=canvas] img');
      if (!(img instanceof HTMLImageElement) || img.naturalWidth === 0) return false;
      const surface = document.createElement('canvas');
      surface.width = img.naturalWidth;
      surface.height = img.naturalHeight;
      const context = surface.getContext('2d');
      if (context === null) return false;
      context.drawImage(img, 0, 0);
      const [red, green, blue] = context.getImageData(1, img.naturalHeight - 2, 1, 1).data;
      return red === 0x12 && green === 0x34 && blue === 0x56;
    }, null, { timeout: 15000, polling: 200 });
  });

  await step('the page raised no errors', async () => {
    assert.deepEqual(pageErrors, []);
    const unexpected = responses.filter((r) => r.status >= 400 && !(r.url === '/api/health' && !noApiRequests));
    assert.deepEqual(unexpected, [], `failed requests: ${JSON.stringify(unexpected)}`);
  });
} catch (err) {
  failed = true;
  console.log(`FAIL setup\n     ${err instanceof Error ? err.stack : String(err)}`);
} finally {
  await browser?.close();
  server.close();
  rmSync(siteRoot, { recursive: true, force: true });
}

console.log(failed ? '\nFAILED' : '\nall static-hosting steps passed');
process.exit(failed ? 1 : 0);
