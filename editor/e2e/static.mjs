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
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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

// A converted custom font for the Open fonts test: lv_font_conv on the first TrueType file found.
const FONT_KEY = 'static_font_28';
const fontSource = [
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
].find((candidate) => existsSync(candidate)) ?? null;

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
    // With nowhere to save, Save is replaced by a download of the same file, and a way to open one.
    assert.equal(await page.getByTestId('save').count(), 0, 'Save is shown although there is nowhere to save');
    assert.equal(await page.getByTestId('download-sidecar').isDisabled(), true, 'nothing to download yet');
    assert.equal(await page.getByTestId('download-sidecar').getAttribute('title'), 'No edits to download');
    assert.equal(await page.getByTestId('open-sidecar').isEnabled(), true);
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

  /** A fingerprint of the picture's pixels, to tell two pictures apart without a reference image. */
  const pictureHash = () =>
    page.evaluate(async () => {
      const img = document.querySelector('[data-testid=canvas] img');
      if (!(img instanceof HTMLImageElement) || img.naturalWidth === 0) return null;
      const surface = document.createElement('canvas');
      surface.width = img.naturalWidth;
      surface.height = img.naturalHeight;
      const context = surface.getContext('2d');
      if (context === null) return null;
      context.drawImage(img, 0, 0);
      let hash = 0x811c9dc5;
      for (const byte of context.getImageData(0, 0, surface.width, surface.height).data) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
      return hash;
    });
  const heightShows = (value) =>
    page.waitForFunction((expected) => new RegExp(`×${expected}$`).test(document.querySelector('[data-testid=properties-box]')?.textContent ?? ''), value, { timeout: 15000 });

  let downloadedSidecar = null;
  await step('the edits download as a sidecar file the converter accepts, and the editor says so', async () => {
    assert.equal(await page.getByTestId('download-sidecar').isEnabled(), true);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-sidecar').click()]);
    assert.equal(download.suggestedFilename(), 'dashboard.lvgl.json', 'the file is named for the page, as the converter looks for it');
    downloadedSidecar = join(siteRoot, 'downloaded.lvgl.json');
    await download.saveAs(downloadedSidecar);
    const sidecar = JSON.parse(readFileSync(downloadedSidecar, 'utf8'));
    assert.deepEqual(sidecar, { version: 1, nodes: { card: { attrs: { height: 90 } } } });
    assert.equal(await page.getByTestId('download-status').innerText(), 'Downloaded');
    assert.equal(await page.getByTestId('edit-count').innerText(), '1 edit', 'downloaded edits are no longer unsaved');
    // The converter, from the same IR, applies it: the card is 90 pixels high in the XML (64 without it).
    const irPath = join(repoRoot, 'tests', 'golden-editor', 'ir_dashboard.json');
    const converted = (extra) => {
      const out = join(siteRoot, `xml-${extra.length}`);
      const run = spawnSync(process.execPath, [join(repoRoot, 'src', 'cli.mjs'), '--from-ir', irPath, '-o', out, '--format', 'xml', ...extra], { encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      return readFileSync(join(out, 'dashboard.xml'), 'utf8');
    };
    const withSidecar = converted(['--overrides', downloadedSidecar]);
    assert.match(withSidecar, /name="card"[^>]*height="90"/);
    assert.doesNotMatch(converted([]), /name="card"[^>]*height="90"/);
  });

  await step('a downloaded sidecar opens again: its edits come back, and Undo takes them away', async () => {
    assert.ok(downloadedSidecar, 'the download step did not produce a file');
    await page.getByTestId('undo').click();
    await heightShows('64');
    await page.getByTestId('sidecar-input').setInputFiles(downloadedSidecar);
    await heightShows('90');
    assert.equal(await page.getByTestId('edit-count').innerText(), '1 edit', 'an opened sidecar is the saved state, so nothing is unsaved');
    await page.getByTestId('undo').click();
    await heightShows('64');
    await page.getByTestId('redo').click();
    await heightShows('90');
  });

  await step('a file that is not a sidecar is refused with the reasons, and the edits stay', async () => {
    const notJson = join(siteRoot, 'broken.lvgl.json');
    writeFileSync(notJson, '{ nope');
    await page.getByTestId('sidecar-input').setInputFiles(notJson);
    await page.getByTestId('load-failure').waitFor({ timeout: 5000 });
    assert.match(await page.getByTestId('load-failure').innerText(), /broken\.lvgl\.json is not valid JSON/);
    const notSidecar = join(siteRoot, 'wrong.lvgl.json');
    writeFileSync(notSidecar, JSON.stringify({ version: 9, nodes: { card: { attrs: { 'bad key': 1 } } } }));
    await page.getByTestId('sidecar-input').setInputFiles(notSidecar);
    await page.getByText('wrong.lvgl.json is not a valid sidecar').waitFor({ timeout: 5000 });
    assert.ok((await page.getByTestId('load-failure').innerText()).split('\n').length >= 2, 'the problems are listed');
    await heightShows('90'); // the refused files changed nothing
    assert.equal(await page.getByTestId('edit-count').innerText(), '1 edit');
    // A good file clears the message.
    await page.getByTestId('sidecar-input').setInputFiles(downloadedSidecar);
    await page.waitForFunction(() => document.querySelector('[data-testid=load-failure]') === null, null, { timeout: 5000 });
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

  await step('fonts opened in the page are drawn: the page says which it is missing, then draws them', async () => {
    if (fontSource === null) {
      if (process.env.CI) throw new Error('no TrueType font was found to convert (install fonts-dejavu-core or fonts-liberation)');
      console.log('     (skipped: no TrueType font found to convert)');
      return;
    }
    const fontsDir = join(siteRoot, 'fonts');
    mkdirSync(fontsDir, { recursive: true });
    const converted = spawnSync(join(repoRoot, 'node_modules', '.bin', 'lv_font_conv'), ['--font', fontSource, '--size', '28', '--bpp', '4', '--range', '0x20-0x7F', '--format', 'bin', '--no-compress', '-o', join(fontsDir, `${FONT_KEY}.bin`)], { encoding: 'utf8' });
    assert.equal(converted.status, 0, `lv_font_conv could not convert ${fontSource}: ${converted.stderr}`);
    const junk = join(fontsDir, 'junk_12.bin');
    writeFileSync(junk, 'this is not an LVGL font');

    const irFile = join(siteRoot, 'fontpage.json');
    writeFileSync(irFile, JSON.stringify({
      format: 'html2lvgl-ir', irVersion: 1, name: 'fontpage', screenMode: false, subjects: [], assets: [], timelines: [],
      view: {
        tag: 'view',
        attrs: { name: 'fontpage', width: 320, height: 120, style_bg_color: '0xffffff', style_border_width: 0, style_pad_all: 0, scrollable: 'false' },
        children: [{ tag: 'lv_label', attrs: { name: 'headline', x: 10, y: 10, text: 'Wag 123 gjpq', style_text_font: FONT_KEY, style_text_color: '0x000000' }, children: [] }],
      },
    }));
    page.once('dialog', (dialog) => void dialog.accept()); // the page being replaced has an unsaved edit
    await page.getByTestId('file-input').setInputFiles(irFile);
    await page.getByTestId('tree-row-headline').waitFor({ timeout: 15000 });

    // Before: the page names a font nothing has loaded, and the editor says which.
    await page.getByText(`${FONT_KEY}`).first().waitFor({ timeout: 5000 });
    assert.match(await page.getByTestId('diagnostics').innerText(), new RegExp(`not loaded[^\\n]*${FONT_KEY}`));
    // The tree appears before the new page's picture does; wait for the 320x120 one, not the previous page's.
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-testid=canvas] img');
      return img instanceof HTMLImageElement && img.naturalWidth === 320 && img.naturalHeight === 120;
    }, null, { timeout: 15000 });
    const withoutFont = await pictureHash();
    assert.notEqual(withoutFont, null, 'no picture');

    // Open the real font together with a file that is not one: the font is used, the other is reported.
    await page.getByTestId('font-input').setInputFiles([join(fontsDir, `${FONT_KEY}.bin`), junk]);
    await page.getByTestId('fonts-count').waitFor({ timeout: 5000 });
    assert.match(await page.getByTestId('fonts-count').innerText(), /Fonts: 1/);
    assert.equal(await page.getByTestId('fonts-count').getAttribute('title'), FONT_KEY);
    await page.getByTestId('fonts-failure').waitFor({ timeout: 5000 });
    assert.match(await page.getByTestId('fonts-failure').innerText(), /junk_12\.bin: not an LVGL binary font/);

    // After: the warning is gone and the picture is drawn in the font.
    await page.waitForFunction((key) => !/not loaded/.test(document.querySelector('[data-testid=diagnostics]')?.textContent ?? '') || !(document.querySelector('[data-testid=diagnostics]')?.textContent ?? '').includes(key), FONT_KEY, { timeout: 10000 });
    let withFont = withoutFont;
    for (let attempt = 0; attempt < 50 && withFont === withoutFont; attempt += 1) {
      await sleep(200);
      withFont = await pictureHash();
    }
    assert.notEqual(withFont, withoutFont, 'the picture did not change when the font was opened');

    // Clearing the fonts takes the page back to the missing-font picture and the warning.
    await page.getByTestId('clear-fonts').click();
    await page.getByTestId('fonts-count').waitFor({ state: 'detached', timeout: 5000 });
    let after = withFont;
    for (let attempt = 0; attempt < 50 && after === withFont; attempt += 1) {
      await sleep(200);
      after = await pictureHash();
    }
    assert.equal(after, withoutFont, 'clearing the fonts did not restore the default-font picture');
    assert.match(await page.getByTestId('diagnostics').innerText(), new RegExp(`not loaded[^\\n]*${FONT_KEY}`));
  });

  // ---- Work kept in this browser (IndexedDB) ----------------------------------------------------------------
  /** What the browser's database holds right now: the kept session (or null) and the kept font keys. */
  const kept = (target = page) =>
    target.evaluate(
      () =>
        new Promise((resolve) => {
          const open = indexedDB.open('html2lvgl-editor');
          open.onerror = () => resolve({ error: String(open.error) });
          open.onsuccess = () => {
            const database = open.result;
            const transaction = database.transaction(['session', 'fonts'], 'readonly');
            const session = transaction.objectStore('session').get('current');
            const fonts = transaction.objectStore('fonts').getAllKeys();
            transaction.oncomplete = () => {
              database.close();
              resolve({ session: session.result ?? null, fonts: fonts.result });
            };
          };
        }),
    );
  /** Wait for the database to hold what a test expects (a write follows the edit by a moment). */
  const waitKept = async (holds, what) => {
    let state = null;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      state = await kept();
      if (holds(state)) return state;
      await sleep(100);
    }
    assert.fail(`${what}; the database holds ${JSON.stringify(state).slice(0, 300)}`);
  };
  const waitRestored = async () => {
    await page.getByTestId('storage-notice').waitFor({ timeout: 10000 });
    await canvas.locator('img').waitFor({ timeout: 15000 });
  };

  await step('edits are kept with the page they belong to, and come back after a reload (undo history does not)', async () => {
    await page.getByTestId('tree-row-headline').click();
    const input = page.getByTestId('attr-x');
    await input.fill('40');
    await input.press('Enter');
    assert.equal(await page.getByTestId('edit-count').innerText(), '1 edit · unsaved');
    const state = await waitKept((held) => held.session?.sidecar?.nodes?.headline?.attrs?.x === 40, 'the edit was not written to the browser');
    assert.equal(state.session.fileName, 'fontpage.json');
    assert.deepEqual(state.session.savedSidecar, { version: 1, nodes: {} }, 'what is unsaved is measured against the saved state, which is kept too');

    page.once('dialog', (dialog) => void dialog.dismiss()); // a reload with unsaved edits must not ask: they are kept
    await page.reload();
    await waitRestored();
    assert.equal(await page.getByTestId('storage-notice').getAttribute('data-kind'), 'restored');
    assert.equal(await page.getByTestId('storage-restored-name').innerText(), 'fontpage.json');
    assert.match(await page.getByTestId('storage-notice').innerText(), /with 1 edit\./);
    assert.equal(await page.getByTestId('edit-count').innerText(), '1 edit · unsaved');
    await page.getByTestId('tree-row-headline').click();
    assert.equal(await page.getByTestId('attr-x').inputValue(), '40');
    assert.equal(await page.getByTestId('undo').isDisabled(), true, 'undo history is not kept');
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-testid=canvas] img');
      return img instanceof HTMLImageElement && img.naturalWidth === 320 && img.naturalHeight === 120;
    }, null, { timeout: 15000 });
  });

  const fontPath = join(siteRoot, 'fonts', `${FONT_KEY}.bin`);
  await step('opened fonts are kept too: after a reload the page is drawn in the font straight away', async () => {
    if (!existsSync(fontPath)) {
      if (process.env.CI) throw new Error('the font step did not leave a converted font to open');
      console.log('     (skipped: no TrueType font found to convert)');
      return;
    }
    const before = await pictureHash();
    await page.getByTestId('font-input').setInputFiles(fontPath);
    await page.getByTestId('fonts-count').waitFor({ timeout: 5000 });
    await waitKept((held) => held.fonts.length === 1 && held.fonts[0] === FONT_KEY, 'the font was not written to the browser');
    let withFont = before;
    for (let attempt = 0; attempt < 50 && withFont === before; attempt += 1) {
      await sleep(200);
      withFont = await pictureHash();
    }
    assert.notEqual(withFont, before, 'the font did not change the picture');

    await page.reload();
    await waitRestored();
    await page.getByTestId('fonts-count').waitFor({ timeout: 5000 });
    assert.match(await page.getByTestId('fonts-count').innerText(), /Fonts: 1/);
    let after = null;
    for (let attempt = 0; attempt < 50 && after !== withFont; attempt += 1) {
      await sleep(200);
      after = await pictureHash();
    }
    assert.equal(after, withFont, 'after the reload the page was not drawn in the kept font');
    assert.doesNotMatch(await page.getByTestId('diagnostics').innerText(), /not loaded/);
  });

  await step('Start fresh forgets the page and its edits, and keeps the fonts', async () => {
    await page.getByTestId('storage-start-fresh').click();
    await page.getByTestId('file-name').filter({ hasText: 'example' }).waitFor({ timeout: 5000 });
    assert.equal(await page.getByTestId('storage-notice').count(), 0);
    assert.equal(await page.getByTestId('edit-count').innerText(), 'no edits');
    const state = await waitKept((held) => held.session === null, 'the session was not forgotten');
    if (existsSync(fontPath)) assert.deepEqual(state.fonts, [FONT_KEY]);
    await page.reload();
    await canvas.locator('img').waitFor({ timeout: 15000 });
    await page.getByTestId('file-name').filter({ hasText: 'example' }).waitFor({ timeout: 5000 });
    assert.equal(await page.getByTestId('storage-notice').count(), 0, 'nothing was kept, so nothing is restored');
    if (existsSync(fontPath)) await page.getByTestId('fonts-count').waitFor({ timeout: 5000 });
  });

  await step('forgetting the fonts forgets them for good', async () => {
    if (!existsSync(fontPath)) {
      if (process.env.CI) throw new Error('the font step did not leave a converted font to open');
      return;
    }
    await page.getByTestId('clear-fonts').click();
    await waitKept((held) => held.fonts.length === 0, 'the fonts were not forgotten');
    await page.reload();
    await canvas.locator('img').waitFor({ timeout: 15000 });
    assert.equal(await page.getByTestId('fonts-count').count(), 0);
  });

  await step('a kept record that cannot be used is thrown away with a message, and the editor still opens', async () => {
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open('html2lvgl-editor');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const database = open.result;
            const transaction = database.transaction(['session'], 'readwrite');
            transaction.objectStore('session').put({ schema: 99, junk: true }, 'current');
            transaction.oncomplete = () => {
              database.close();
              resolve(undefined);
            };
          };
        }),
    );
    await page.reload();
    await canvas.locator('img').waitFor({ timeout: 15000 });
    await page.getByTestId('storage-notice').waitFor({ timeout: 5000 });
    assert.equal(await page.getByTestId('storage-notice').getAttribute('data-kind'), 'discarded');
    assert.match(await page.getByTestId('storage-notice').innerText(), /could not be restored.*different version of the editor.*thrown away/);
    await page.getByTestId('file-name').filter({ hasText: 'example' }).waitFor({ timeout: 5000 });
    await waitKept((held) => held.session === null, 'the unusable record was not removed');
  });

  await step('with no browser storage the editor says so, and edits, drawing and download still work', async () => {
    const isolated = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    try {
      await isolated.addInitScript(() => {
        Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true });
      });
      const bare = await isolated.newPage();
      const bareErrors = [];
      bare.on('pageerror', (error) => bareErrors.push(error.message));
      await bare.goto(pageUrl);
      await bare.getByTestId('canvas').locator('img').waitFor({ timeout: 20000 });
      await bare.getByTestId('storage-notice').waitFor({ timeout: 5000 });
      assert.equal(await bare.getByTestId('storage-notice').getAttribute('data-kind'), 'unavailable');
      assert.match(await bare.getByTestId('storage-notice').innerText(), /not letting the editor keep anything/);
      await bare.getByTestId('tree-row-card').click();
      const input = bare.getByTestId('attr-height');
      await input.fill('90');
      await input.press('Enter');
      await bare.waitForFunction(() => /×90$/.test(document.querySelector('[data-testid=properties-box]')?.textContent ?? ''), null, { timeout: 15000 });
      const [download] = await Promise.all([bare.waitForEvent('download'), bare.getByTestId('download-sidecar').click()]);
      assert.equal(download.suggestedFilename(), 'dashboard.lvgl.json');
      await bare.getByTestId('storage-dismiss').click();
      assert.equal(await bare.getByTestId('storage-notice').count(), 0);
      assert.deepEqual(bareErrors, []);
    } finally {
      await isolated.close();
    }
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
