#!/usr/bin/env node
/**
 * Build the editor as a static site you can upload to any file host:
 *
 *   node scripts/build-static.mjs [--skip-wasm] [--out <dir>] [--api-base <url>]
 *
 * It builds LVGL for WebAssembly (unless the build is already in editor/wasm/ and
 * you pass --skip-wasm), builds the editor with the preview API turned off, and
 * checks the result is self-contained (scripts/check-static.mjs). The site draws
 * everything in the browser, so it needs no server code at all. Without a preview
 * API there is nowhere to save: edits live in the page, and an IR file is opened
 * with the Open button. The URLs are relative, so the folder works from the root
 * of a host or from any sub-path.
 *
 * Needs Emscripten on PATH for the WebAssembly step (see build-wasm.mjs).
 * --api-base builds the site to use a preview API at that URL instead of none
 * (it must allow this site's origin: html2lvgl --preview-api --allow-origin ...).
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { argv, env, exit } from 'node:process';
import { fileURLToPath } from 'node:url';

const editorRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** @param {string} flag @returns {string | null} */
function option(flag) {
  const index = argv.indexOf(flag);
  return index >= 0 && index + 1 < argv.length ? (argv[index + 1] ?? null) : null;
}

/** Run a command in the editor directory with its output on stderr; true when it succeeded. */
function run(command, args, extraEnv = {}) {
  console.error(`$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { cwd: editorRoot, stdio: ['inherit', 2, 2], env: { ...env, ...extraEnv } });
  return result.error === undefined && result.status === 0;
}

function fail(message) {
  console.error(`build-static: ${message}`);
  exit(1);
}

const out = resolve(option('--out') ?? join(editorRoot, 'dist-static'));
const apiBase = option('--api-base');
const wasmFiles = ['lvgl_preview.js', 'lvgl_preview.wasm'].map((name) => join(editorRoot, 'wasm', name));

if (argv.includes('--skip-wasm')) {
  const missing = wasmFiles.filter((file) => !existsSync(file));
  if (missing.length > 0) fail(`--skip-wasm, but ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} missing; run \`npm run build:wasm\` first`);
} else if (!run(process.execPath, [join('scripts', 'build-wasm.mjs')])) {
  fail('building LVGL for WebAssembly failed; the output above says why (is Emscripten on the PATH?)');
}

const viteEnv = { NODE_ENV: 'production', VITE_PREVIEW_API: apiBase === null ? 'off' : 'on', ...(apiBase === null ? {} : { VITE_API_BASE: apiBase }) };
if (!run(process.execPath, [join('node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', out, '--emptyOutDir'], viteEnv)) fail('the editor build failed; see above');
if (!run(process.execPath, [join('scripts', 'check-static.mjs'), '--dist', out, '--expect-wasm'])) fail('the build is not a self-contained static site; see above');

console.error(`\nbuild-static: the site is in ${out}. Upload that folder to any static host (see EDITOR.md, "Hosting the editor as a static site").`);
