/**
 * IR files and `--from-ir`: reading and writing the IR on disk, and emitting
 * files from it without a browser. The IR itself (validation, import, export,
 * `emitFromIr`) is in ir-core.mjs, which has no Node imports; everything there
 * is re-exported from here, so existing imports of ir.mjs keep working.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { globalsXml } from './behavior.mjs';
import { applySidecar, sidecarFor } from './overrides.mjs';
import { createDiagnostics } from './diagnostics.mjs';
import { IrError, importIr, stringifyIr, emitFromIr } from './ir-core.mjs';

export * from './ir-core.mjs';

/* -------------------------------------------------------------- file helpers */

/** Write IR text to `file` (creating directories). */
export function writeIrFile(ir, file) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, stringifyIr(ir));
}

/** Read and import an IR file; the error message names the file. */
export function readIrFile(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    throw new Error(`cannot read IR file ${file}: ${e.message}`);
  }
  try {
    return importIr(text);
  } catch (e) {
    if (e instanceof IrError) throw new Error(`${file}: ${e.message}`);
    throw e;
  }
}

/** The sidecar paired with an IR file: page.ir.json and page.json both use page.lvgl.json. */
export const sidecarForIr = (irFile) => sidecarFor(irFile.replace(/\.ir\.json$/i, '.json'));

/**
 * `html2lvgl --from-ir`: emit files from IR files without a browser.
 * Applies the page's sidecar (explicit `overrides` for a single file, else the
 * one next to each IR file) before the emitters, like the normal flow.
 *
 * @param {{ files: string[], output: string, formats: Set<string>|string[], lvInclude?: string, overrides?: string, log?: (s: string) => void, warn?: (s: string) => void }} o
 */
export function runFromIr({ files, output, formats, lvInclude = 'lvgl.h', overrides, log = console.log, warn = console.warn }) {
  if (overrides && files.length > 1) throw new Error('--overrides applies to a single IR file; several screens each use their own <page>.lvgl.json');
  mkdirSync(output, { recursive: true });
  const imported = files.map((f) => ({ file: f, ir: readIrFile(f) }));
  const names = imported.map(({ ir }) => ir.name);
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) throw new Error(`IR files must describe distinct pages; "${dup}" appears more than once`);
  const allSubjects = [];
  for (const { file, ir } of imported) {
    const diagnostics = createDiagnostics();
    const applied = applySidecar(ir.view, { path: overrides ?? sidecarForIr(file), explicit: Boolean(overrides), diagnostics });
    const { files: out } = emitFromIr(ir, { formats, lvInclude, view: applied.view });
    for (const [fname, text] of Object.entries(out)) {
      if (fname === 'globals.xml') continue; // merged below: one file serves every screen
      writeFileSync(join(output, fname), text);
    }
    allSubjects.push(...ir.subjects);
    log(`wrote ${Object.keys(out).filter((n) => n !== 'globals.xml').map((n) => join(output, n)).join(', ')}`);
    for (const d of diagnostics.list()) warn(`${d.code}: ${d.message}`);
  }
  const wantsXml = [...formats].includes('xml');
  const globals = wantsXml ? globalsXml(allSubjects) : null;
  if (globals) {
    writeFileSync(join(output, 'globals.xml'), globals);
    log(`wrote ${join(output, 'globals.xml')} (register it as the "globals" component before creating screens)`);
  }
}
