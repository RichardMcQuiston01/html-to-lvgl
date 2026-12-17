#!/usr/bin/env node
/**
 * Check that a built editor (`dist/`) can be hosted as a static site, from the
 * root of a host or from any sub-path, with or without the WebAssembly renderer.
 *
 *   node scripts/check-static.mjs [--dist <dir>] [--expect-wasm | --no-wasm]
 *
 * What it checks (no browser needed):
 *   - index.html exists and every URL in it is relative and points at a file that exists;
 *   - no built file contains an absolute `/assets/` URL, which would break under a sub-path;
 *   - the JavaScript is a production build, not React's development build;
 *   - with --expect-wasm: exactly one `.wasm` is in assets/ with a content hash in its name
 *     (so a redeploy is never served from a stale cache), and the JavaScript refers to it;
 *     with --no-wasm: there is none, and the editor is told so at run time (it uses the preview API).
 * Exits 1 listing every problem; prints a size summary on success.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { argv, exit } from 'node:process';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const editorRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** @param {string} flag @returns {string | null} */
function option(flag) {
  const index = argv.indexOf(flag);
  return index >= 0 && index + 1 < argv.length ? resolve(argv[index + 1]) : null;
}

const dist = option('--dist') ?? join(editorRoot, 'dist');
const expectWasm = argv.includes('--expect-wasm');
const expectNoWasm = argv.includes('--no-wasm');
if (expectWasm && expectNoWasm) {
  console.error('check-static: choose --expect-wasm or --no-wasm, not both');
  exit(2);
}

/** @type {string[]} */
const problems = [];

/** Every file under a directory, as paths relative to it. */
function listFiles(directory, prefix = '') {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(directory, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`],
  );
}

if (!existsSync(join(dist, 'index.html'))) {
  console.error(`check-static: ${join(dist, 'index.html')} does not exist; run \`npm run build\` first`);
  exit(1);
}

const files = listFiles(dist);
const indexHtml = readFileSync(join(dist, 'index.html'), 'utf8');

// 1. Every URL in index.html is relative and resolves to a file in dist.
for (const match of indexHtml.matchAll(/\s(?:src|href)="([^"]*)"/g)) {
  const url = match[1] ?? '';
  if (url.startsWith('data:')) continue;
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//')) {
    problems.push(`index.html refers to another origin: ${url}`);
  } else if (url.startsWith('/')) {
    problems.push(`index.html has an absolute URL, which breaks under a sub-path: ${url} (the build's base must be './')`);
  } else if (!existsSync(join(dist, url.replace(/[?#].*$/, '')))) {
    problems.push(`index.html refers to ${url}, which is not in ${dist}`);
  }
}

// 2. No built file hard-codes an absolute /assets/ URL.
for (const file of files.filter((name) => /\.(?:js|css|html)$/.test(name))) {
  const text = readFileSync(join(dist, file), 'utf8');
  const absolute = text.match(/["'(]\/assets\/[^"')\s]+/);
  if (absolute !== null) problems.push(`${file} contains an absolute asset URL (${absolute[0].slice(1)})`);
}

// 3. The JavaScript is a production build: React's development build is about 50% larger and prints a console hint.
for (const file of files.filter((name) => name.endsWith('.js'))) {
  if (readFileSync(join(dist, file), 'utf8').includes('Download the React DevTools')) {
    problems.push(`${file} contains React's development build (was NODE_ENV set to development when it was built?)`);
  }
}

// 4. The WebAssembly build is in, hashed, and referenced; or it is not in at all.
const wasmFiles = files.filter((name) => name.endsWith('.wasm'));
if (expectWasm) {
  if (wasmFiles.length !== 1) {
    problems.push(`expected exactly one .wasm in the build, found ${wasmFiles.length}${wasmFiles.length > 0 ? `: ${wasmFiles.join(', ')}` : ' (run `npm run build:wasm` before `npm run build`)'}`);
  } else {
    const wasm = wasmFiles[0] ?? '';
    const base = wasm.split('/').pop() ?? wasm;
    if (!/-[A-Za-z0-9_-]{6,}\.wasm$/.test(base)) problems.push(`${wasm} has no content hash in its name, so a redeploy can be served from a stale cache`);
    const referenced = files.filter((name) => name.endsWith('.js')).some((name) => readFileSync(join(dist, name), 'utf8').includes(base));
    if (!referenced) problems.push(`no JavaScript file refers to ${base}, so the editor would never load it`);
  }
}
if (expectNoWasm && wasmFiles.length > 0) problems.push(`--no-wasm, but the build contains ${wasmFiles.join(', ')}`);

if (problems.length > 0) {
  console.error(`check-static: ${dist} is not a self-contained static site:\n  - ${problems.join('\n  - ')}`);
  exit(1);
}

const total = files.reduce((sum, name) => sum + statSync(join(dist, name)).size, 0);
const gzipped = files.reduce((sum, name) => sum + gzipSync(readFileSync(join(dist, name))).length, 0);
console.log(`check-static: ok. ${files.length} files, ${(total / 1024).toFixed(0)} KB (${(gzipped / 1024).toFixed(0)} KB gzipped)${wasmFiles.length > 0 ? `, WebAssembly renderer included (${wasmFiles[0]})` : ', no WebAssembly renderer (the editor uses the preview API)'}`);
