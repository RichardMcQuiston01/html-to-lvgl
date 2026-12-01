/**
 * The fonts directory (src/fonts-dir.mjs): the converted `<key>.bin` fonts the
 * editor's preview can use. The module, the preview API's /fonts routes, and
 * the render program being given the fonts (with a fake program, so no LVGL is
 * needed).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync, mkdirSync, symlinkSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FONT_KEY, MAX_FONT_BYTES, checkFontsDir, listFonts, readFont } from '../src/fonts-dir.mjs';
import { createRenderProgramRenderer, startPreviewApi } from '../src/render-api.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dashboard = JSON.parse(readFileSync(join(here, 'golden-editor', 'ir_dashboard.json'), 'utf8'));

const scratch = mkdtempSync(join(tmpdir(), 'fonts-dir-test-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));
const freshDir = () => mkdtempSync(join(scratch, 't'));

/** A directory with the given font files (`{ key: bytes }`). */
function fontsDirWith(fonts) {
  const dir = freshDir();
  for (const [key, bytes] of Object.entries(fonts)) writeFileSync(join(dir, `${key}.bin`), bytes);
  return dir;
}

/* ------------------------------------------------------------------ module */

test('FONT_KEY accepts the names XML uses and nothing that could leave the directory', () => {
  for (const ok of ['liberation_sans_700_28', 'a-b', 'A', 'x'.repeat(100)]) assert.ok(FONT_KEY.test(ok), ok);
  for (const bad of ['', '.', '..', '../x', 'a/b', 'a\\b', 'a.b', 'a b', 'x'.repeat(101), 'a\0b', '%2e%2e']) {
    assert.ok(!FONT_KEY.test(bad), JSON.stringify(bad));
  }
});

test('checkFontsDir: a directory is fine; a missing path or a file says what is wrong', () => {
  const dir = freshDir();
  assert.deepEqual(checkFontsDir(dir), { ok: true, path: dir });
  const missing = checkFontsDir(join(dir, 'nope'));
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'fonts_dir_invalid');
  writeFileSync(join(dir, 'a-file'), 'x');
  assert.match(checkFontsDir(join(dir, 'a-file')).message, /is not a directory/);
});

test('listFonts: only <key>.bin regular files, sorted, with size and time; everything else is skipped', () => {
  const dir = fontsDirWith({ zeta_28: Buffer.alloc(30, 1), alpha_12: Buffer.alloc(10, 2) });
  writeFileSync(join(dir, 'notes.txt'), 'not a font');
  writeFileSync(join(dir, 'bad name.bin'), 'x');
  writeFileSync(join(dir, '.hidden.bin'), 'x');
  writeFileSync(join(dir, 'empty.bin'), '');
  mkdirSync(join(dir, 'a_directory.bin'));
  writeFileSync(join(dir, 'target.bin'), 'x');
  symlinkSync(join(dir, 'target.bin'), join(dir, 'linked.bin'));
  const listed = listFonts(dir);
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.fonts.map((f) => [f.key, f.bytes]), [['alpha_12', 10], ['target', 1], ['zeta_28', 30]]);
  assert.equal(listed.fonts[0].path, join(dir, 'alpha_12.bin'));
  assert.equal(typeof listed.fonts[0].mtimeMs, 'number');
});

test('listFonts skips a file over the size limit, and says nothing is wrong with the directory', () => {
  const dir = freshDir();
  writeFileSync(join(dir, 'huge.bin'), Buffer.alloc(MAX_FONT_BYTES + 1));
  assert.deepEqual(listFonts(dir), { ok: true, fonts: [] });
});

test('listFonts on a missing directory is a failure, not a throw', () => {
  const listed = listFonts(join(freshDir(), 'gone'));
  assert.equal(listed.ok, false);
  assert.equal(listed.code, 'fonts_dir_unreadable');
});

test('readFont returns the bytes by key; a bad key, a link and an unknown key are refused', () => {
  const bytes = Buffer.from([1, 2, 3, 4, 5]);
  const dir = fontsDirWith({ real_28: bytes });
  writeFileSync(join(dir, 'target.bin'), 'x');
  symlinkSync(join(dir, 'target.bin'), join(dir, 'linked.bin'));
  const ok = readFont(dir, 'real_28');
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.data, bytes);
  for (const bad of ['../real_28', 'real_28.bin', 'a/b', '', '%2e%2e']) {
    const refused = readFont(dir, bad);
    assert.equal(refused.ok, false, bad);
    assert.equal(refused.code, 'invalid_font_key', bad);
  }
  const link = readFont(dir, 'linked');
  assert.equal(link.ok, false);
  assert.equal(link.code, 'font_not_found');
  const unknown = readFont(dir, 'nope_28');
  assert.equal(unknown.code, 'font_not_found');
  assert.match(unknown.message, /real_28/, 'the message names what the directory does hold');
});

/* -------------------------------------------------------------------- HTTP */

function request(api, { method = 'GET', path = '/', headers = {} }) {
  return new Promise((ok, bad) => {
    const req = http.request({ host: '127.0.0.1', port: api.port, method, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', bad);
    req.end();
  });
}
const json = (res) => JSON.parse(res.body.toString('utf8'));
const idle = { render: async () => { throw new Error('not used'); } };

async function withApi(options, fn) {
  const api = await startPreviewApi({ port: 0, renderer: idle, ...options });
  try {
    return await fn(api);
  } finally {
    await api.close();
  }
}

test('GET /fonts lists key and size, never a path; without a fonts directory it lists nothing', async () => {
  const dir = fontsDirWith({ one_28: Buffer.alloc(7, 1), two_12: Buffer.alloc(9, 2) });
  await withApi({ fontsDir: dir }, async (api) => {
    const res = await request(api, { path: '/fonts' });
    assert.equal(res.status, 200);
    assert.deepEqual(json(res), { ok: true, fonts: [{ key: 'one_28', bytes: 7 }, { key: 'two_12', bytes: 9 }] });
    assert.ok(!res.body.toString().includes(dir), 'the server path is not leaked');
    assert.equal(res.headers['cache-control'], 'no-store');
  });
  await withApi({}, async (api) => {
    assert.deepEqual(json(await request(api, { path: '/fonts' })), { ok: true, fonts: [] });
    const one = await request(api, { path: '/fonts/one_28' });
    assert.equal(one.status, 404);
    assert.match(json(one).message, /--fonts/);
  });
});

test('GET /fonts/<key> serves the font bytes as a binary body', async () => {
  const bytes = Buffer.from(Array.from({ length: 300 }, (_, i) => i % 256));
  await withApi({ fontsDir: fontsDirWith({ real_28: bytes }) }, async (api) => {
    const res = await request(api, { path: '/fonts/real_28' });
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'application/octet-stream');
    assert.equal(Number(res.headers['content-length']), 300);
    assert.deepEqual(res.body, bytes);
  });
});

test('GET /fonts/<key>: a bad key is 400, an unknown one is 404, and nothing outside the directory can be named', async () => {
  const dir = fontsDirWith({ real_28: Buffer.alloc(4, 1) });
  writeFileSync(join(dirname(dir), 'outside.bin'), 'secret');
  await withApi({ fontsDir: dir }, async (api) => {
    for (const path of ['/fonts/..%2Foutside', '/fonts/%2e%2e%2foutside', '/fonts/real_28.bin', '/fonts/a%00b', '/fonts/%E0%A4%A']) {
      const res = await request(api, { path });
      assert.equal(res.status, 400, path);
      assert.equal(json(res).code, 'invalid_font_key', path);
      assert.ok(!res.body.toString().includes('secret'), path);
    }
    const unknown = await request(api, { path: '/fonts/missing_28' });
    assert.equal(unknown.status, 404);
    assert.equal(json(unknown).code, 'font_not_found');
  });
});

test('/fonts accepts only GET, and an unreadable directory is a 500 with the reason', async () => {
  const dir = fontsDirWith({ a_1: Buffer.alloc(2) });
  await withApi({ fontsDir: dir }, async (api) => {
    const post = await request(api, { method: 'POST', path: '/fonts' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.allow, 'GET');
    rmSync(dir, { recursive: true, force: true });
    const gone = await request(api, { path: '/fonts' });
    assert.equal(gone.status, 500);
    assert.equal(json(gone).code, 'fonts_dir_unreadable');
  });
});

/* ------------------------------------------------ the render program gets them */

const BMP_JS = `
const w = 320, h = 240, stride = w * 3, buf = Buffer.alloc(54 + stride * h);
buf.write('BM'); buf.writeUInt32LE(buf.length, 2); buf.writeUInt32LE(54, 10); buf.writeUInt32LE(40, 14);
buf.writeInt32LE(w, 18); buf.writeInt32LE(h, 22); buf.writeUInt16LE(1, 26); buf.writeUInt16LE(24, 28);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = 54 + y * stride + x * 3; buf[o] = 0; buf[o + 1] = 0; buf[o + 2] = 255; }
require('fs').writeFileSync(process.argv[3], buf);
`;

/** A fake render program that records its whole argument list per run. */
function recordingProgram() {
  const dir = freshDir();
  const file = join(dir, 'fake-render.cjs');
  const log = join(dir, 'args.log');
  writeFileSync(file, `#!/usr/bin/env node\nconst fs = require('fs');\nfs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n${BMP_JS}`);
  chmodSync(file, 0o755);
  const runs = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
  return { file, runs };
}
const fontArgs = (args) => args.filter((a) => a.startsWith('--font='));

test('the renderer passes every font in the directory to the render program as --font=key=path', async () => {
  const dir = fontsDirWith({ beta_20: Buffer.alloc(5, 1), alpha_28: Buffer.alloc(5, 2) });
  const program = recordingProgram();
  const renderer = createRenderProgramRenderer({ binary: program.file, fontsDir: dir });
  await renderer.render({ ir: dashboard });
  assert.deepEqual(fontArgs(program.runs()[0]), [`--font=alpha_28=${join(dir, 'alpha_28.bin')}`, `--font=beta_20=${join(dir, 'beta_20.bin')}`]);
});

test('without a fonts directory no --font is passed', async () => {
  const program = recordingProgram();
  await createRenderProgramRenderer({ binary: program.file }).render({ ir: dashboard });
  assert.deepEqual(fontArgs(program.runs()[0]), []);
});

test('a font added or changed later is used without restarting, and is not served from a stale picture', async () => {
  const dir = fontsDirWith({ first_28: Buffer.alloc(8, 1) });
  const program = recordingProgram();
  const renderer = createRenderProgramRenderer({ binary: program.file, fontsDir: dir });
  await renderer.render({ ir: dashboard });
  assert.equal((await renderer.render({ ir: dashboard })).cached, true, 'unchanged fonts: a cache hit');
  assert.equal(program.runs().length, 1);

  writeFileSync(join(dir, 'second_12.bin'), Buffer.alloc(8, 2)); // a new font
  const added = await renderer.render({ ir: dashboard });
  assert.equal(added.cached, undefined, 'a new font is a new render');
  assert.deepEqual(fontArgs(program.runs()[1]).length, 2);

  writeFileSync(join(dir, 'first_28.bin'), Buffer.alloc(20, 3)); // the same name with other bytes
  const changed = await renderer.render({ ir: dashboard });
  assert.equal(changed.cached, undefined, 'a font that changed is a new render');
  assert.equal(program.runs().length, 3);

  utimesSync(join(dir, 'first_28.bin'), new Date(1_000_000), new Date(2_000_000)); // the same size, a new time
  await renderer.render({ ir: dashboard });
  assert.equal(program.runs().length, 4, 'a font touched since the last render is a new render');
});

test('an unreadable fonts directory renders without the fonts and says so', async () => {
  const dir = fontsDirWith({ gone_28: Buffer.alloc(3) });
  const program = recordingProgram();
  const renderer = createRenderProgramRenderer({ binary: program.file, fontsDir: dir });
  rmSync(dir, { recursive: true, force: true });
  const result = await renderer.render({ ir: dashboard });
  assert.deepEqual(fontArgs(program.runs()[0]), []);
  assert.ok(result.diagnostics.some((d) => d.level === 'warning' && /custom fonts were not loaded/.test(d.message)), JSON.stringify(result.diagnostics));
});
