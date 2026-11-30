#!/usr/bin/env node
/**
 * M5 spike: render every golden page with the native render program and with
 * the WebAssembly build (run under Node), and compare the pixels.
 *
 *   node spike/wasm/compare.mjs --native <build/render> --wasm <build/render.js>
 *
 * Exit status is 0 only when every page is byte-identical. The cases are the
 * ones CI renders: tests/golden/*.xml, the componentized React goldens, and the
 * multi-screen goldens (with a click).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { argv, exit } from 'node:process';

const repo = resolve(import.meta.dirname, '..', '..');

/** @param {string} flag @returns {string | null} */
function option(flag) {
  const index = argv.indexOf(flag);
  return index >= 0 && index + 1 < argv.length ? resolve(argv[index + 1]) : null;
}

const nativeBinary = option('--native');
const wasmScript = option('--wasm');
if (nativeBinary === null || wasmScript === null) {
  console.error('usage: node spike/wasm/compare.mjs --native <render> --wasm <render.js>');
  exit(2);
}

/** @typedef {{ name: string, args: string[] }} RenderCase */

/** @returns {RenderCase[]} */
function listCases() {
  const cases = [];
  const golden = join(repo, 'tests', 'golden');
  for (const file of readdirSync(golden).filter((f) => f.endsWith('.xml')).sort()) {
    cases.push({ name: `golden/${file}`, args: [join(golden, file)] });
  }
  const react = join(repo, 'tests', 'golden-react');
  for (const dir of readdirSync(react).sort()) {
    const folder = join(react, dir);
    if (!statSync(folder).isDirectory()) continue;
    const components = readdirSync(folder).filter((f) => f.endsWith('.xml') && f !== `${dir}.xml`).sort().map((f) => join(folder, f));
    cases.push({ name: `golden-react/${dir}`, args: [join(folder, `${dir}.xml`), ...components] });
  }
  const nav = join(repo, 'tests', 'golden-nav');
  const screens = readdirSync(nav).filter((f) => f.endsWith('.xml')).sort();
  for (const file of screens) {
    const siblings = screens.filter((f) => f !== file).map((f) => join(nav, f));
    cases.push({ name: `golden-nav/${file}`, args: [join(nav, file), ...siblings] });
  }
  cases.push({ name: 'golden-nav/home.xml --click', args: [join(nav, 'home.xml'), join(nav, 'settings.xml'), '--click=to_settings'] });
  return cases;
}

/**
 * Run one program on one case. `args[0]` is the page; the output path goes second.
 * @param {string[]} command  e.g. [binary] or ['node', script]
 * @param {RenderCase} testCase
 * @param {string} outPath
 * @returns {{ ok: boolean, milliseconds: number, stderr: string }}
 */
function run(command, testCase, outPath) {
  const [page, ...rest] = testCase.args;
  const started = process.hrtime.bigint();
  const result = spawnSync(command[0], [...command.slice(1), page, outPath, ...rest], { encoding: 'utf8' });
  const milliseconds = Number(process.hrtime.bigint() - started) / 1e6;
  // A crash can dump a whole generated source file to stderr; the cause is at the end.
  const stderr = (result.stderr ?? '').trim();
  return { ok: result.status === 0, milliseconds, stderr: stderr.length > 400 ? `...${stderr.slice(-400)}` : stderr };
}

const work = mkdtempSync(join(tmpdir(), 'wasm-compare-'));
let identical = 0;
const rows = [];
try {
  for (const testCase of listCases()) {
    const nativeOut = join(work, 'native.bmp');
    const wasmOut = join(work, 'wasm.bmp');
    const native = run([nativeBinary], testCase, nativeOut);
    const wasm = run(['node', wasmScript], testCase, wasmOut);
    if (!native.ok || !wasm.ok) {
      rows.push({ name: testCase.name, verdict: `FAILED to render (native ${native.ok ? 'ok' : native.stderr.trim()}; wasm ${wasm.ok ? 'ok' : wasm.stderr.trim()})`, native: native.milliseconds, wasm: wasm.milliseconds });
      continue;
    }
    const a = readFileSync(nativeOut);
    const b = readFileSync(wasmOut);
    let differing = 0;
    if (a.length !== b.length) differing = -1;
    else for (let i = 54; i < a.length; i += 1) if (a[i] !== b[i]) differing += 1;
    if (differing === 0) identical += 1;
    rows.push({ name: testCase.name, verdict: differing === 0 ? 'identical' : differing < 0 ? 'different size' : `${differing} bytes differ`, native: native.milliseconds, wasm: wasm.milliseconds });
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

for (const row of rows) {
  console.log(`${row.verdict.startsWith('identical') ? 'ok  ' : 'DIFF'} ${basename(row.name).padEnd(34)} ${row.verdict}  (native ${row.native.toFixed(0)} ms, wasm ${row.wasm.toFixed(0)} ms, process start included)`);
}
console.log(`\n${identical} of ${rows.length} pages are pixel-identical`);
exit(identical === rows.length ? 0 : 1);
