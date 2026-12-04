#!/usr/bin/env node
/**
 * Build LVGL for WebAssembly and put it where the editor's build picks it up
 * (editor/wasm/lvgl_preview.js and .wasm). Optional: without these files the
 * editor draws through the preview API's render program instead. With them,
 * `vite build` bundles both files into dist/ with content hashes in their names.
 *
 *   node scripts/build-wasm.mjs [--lvgl-dir <LVGL v9.4.0 checkout>] [--out <dir>]
 *
 * Needs Emscripten on PATH (`source emsdk_env.sh`), CMake, and git (to fetch LVGL
 * when no checkout is given; the clone `html2lvgl --build-render` makes is reused).
 * The sources are ../spike/wasm; see its README for what the build contains.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { argv, env, exit } from 'node:process';
import { fileURLToPath } from 'node:url';
import { LVGL_REPO, LVGL_VERSION, lvglCloneDir } from '../../src/render-build.mjs';

const editorRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(editorRoot, '..');

/** @param {string} flag @returns {string | null} */
function option(flag) {
  const index = argv.indexOf(flag);
  return index >= 0 && index + 1 < argv.length ? resolve(argv[index + 1]) : null;
}

/** Run a command with its output on stderr; true when it succeeded. */
function run(command, args) {
  console.error(`$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { stdio: ['inherit', 2, 2] });
  return result.error === undefined && result.status === 0;
}

function fail(message) {
  console.error(`build-wasm: ${message}`);
  exit(1);
}

for (const [tool, hint] of [
  ['emcc', 'Install Emscripten (https://emscripten.org/docs/getting_started/downloads.html) and run `source <emsdk>/emsdk_env.sh` first.'],
  ['cmake', 'Install CMake.'],
]) {
  if (spawnSync(tool, ['--version'], { stdio: 'ignore' }).status !== 0) fail(`${tool} not found on PATH. ${hint}`);
}

let lvglDir = option('--lvgl-dir') ?? (env['LVGL_DIR'] ? resolve(env['LVGL_DIR']) : lvglCloneDir());
if (!existsSync(join(lvglDir, 'CMakeLists.txt'))) {
  if (option('--lvgl-dir') !== null) fail(`${lvglDir} has no CMakeLists.txt; point --lvgl-dir at an LVGL v${LVGL_VERSION} checkout.`);
  mkdirSync(dirname(lvglDir), { recursive: true });
  if (!run('git', ['clone', '--depth', '1', '--branch', `v${LVGL_VERSION}`, LVGL_REPO, lvglDir])) fail(`could not clone LVGL v${LVGL_VERSION}; clone it yourself and pass --lvgl-dir.`);
}
lvglDir = resolve(lvglDir);

// Outside the repository on purpose: its package.json says "type": "module", which would make Node load
// Emscripten's CommonJS-style output as an ES module (only the `render_wasm` target is affected, but keep it simple).
const buildDir = join(tmpdir(), `html2lvgl-wasm-build-${LVGL_VERSION}`);
mkdirSync(buildDir, { recursive: true });
if (!run('emcmake', ['cmake', '-S', join(repoRoot, 'spike', 'wasm'), '-B', buildDir, `-DLVGL_DIR=${lvglDir}`, '-DCMAKE_BUILD_TYPE=Release'])) fail('cmake could not configure the build; the output above says why.');
if (!run('cmake', ['--build', buildDir, '--target', 'lvgl_preview', '--parallel'])) fail('the build failed; see the compiler output above.');

const outDir = option('--out') ?? join(editorRoot, 'wasm');
mkdirSync(outDir, { recursive: true });
for (const file of ['lvgl_preview.js', 'lvgl_preview.wasm']) {
  const built = join(buildDir, file);
  if (!existsSync(built)) {
    rmSync(join(outDir, file), { force: true });
    fail(`the build finished but ${built} does not exist.`);
  }
  copyFileSync(built, join(outDir, file));
}
console.error(`build-wasm: wrote ${join(outDir, 'lvgl_preview.js')} and lvgl_preview.wasm`);
