/**
 * The editor runs the converter's IR, sidecar and XML emission in the browser
 * (editor/src/lib/wasmRenderer.ts). That only works while everything those
 * modules import, directly or not, is free of Node built-ins and packages.
 * This test walks the imports and fails with the offending chain, so a new
 * `import { readFileSync } from 'node:fs'` deep in the conversion code is caught
 * here and not in a browser console.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The entry points the editor imports. */
const ENTRY_POINTS = ['src/ir-core.mjs', 'src/overrides-core.mjs', 'src/overrides-structure.mjs', 'src/component-builders.mjs'];

/** `import x from 'y'`, `import 'y'`, `export * from 'y'`, `export { x } from 'y'` at the start of a statement. */
const IMPORT = /^(?:import\s+(?:[^;'"]*?\sfrom\s*)?|export\s+[^;'"]*?\sfrom\s*)['"]([^'"]+)['"]/gm;

/** @returns {{ files: string[], outside: { chain: string, specifier: string }[] }} */
function walk(entry) {
  const files = [];
  const outside = [];
  const visit = (file, chain) => {
    if (files.includes(file)) return;
    files.push(file);
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(IMPORT)) {
      const specifier = match[1];
      const here = [...chain, relative(root, file)];
      if (specifier.startsWith('.')) visit(resolve(dirname(file), specifier), here);
      else outside.push({ chain: here.join(' -> '), specifier });
    }
  };
  visit(resolve(root, entry), []);
  return { files, outside };
}

for (const entry of ENTRY_POINTS) {
  test(`${entry} imports no Node built-ins or packages, so the editor can run it in a browser`, () => {
    const { files, outside } = walk(entry);
    assert.ok(files.length >= 1);
    assert.deepEqual(outside, [], `these imports need Node: ${outside.map((o) => `${o.specifier} (via ${o.chain})`).join('; ')}`);
  });
}

test('the walk would notice a Node import (the check is not vacuous)', () => {
  const { files, outside } = walk('src/ir.mjs'); // ir.mjs deliberately reads and writes files
  assert.ok(files.length > 10);
  assert.ok(outside.some((o) => o.specifier === 'node:fs'), 'ir.mjs imports node:fs and the walk must see it');
});
