import { applyOverrides, validateOverrides } from '../../../src/overrides-core.mjs';
import { stringifyIr, validateIr } from '../../../src/ir-core.mjs';
import type { StructureNode } from '../../../src/overrides-structure.mjs';
import { countEdits } from './sidecar';
import type { IrDocument, SidecarOverrides } from './types';

/**
 * The file name an edited IR is offered under: `<page>.edited.ir.json`. It is deliberately not `<page>.ir.json`:
 * html2lvgl pairs an IR file with the sidecar of the same stem (`page.ir.json` with `page.lvgl.json`), and this file
 * already holds the sidecar's edits, so it must not meet the old sidecar and have them applied a second time.
 */
export const editedIrFileName = (pageName: string): string => `${pageName}.edited.ir.json`;

export type EditedIr =
  | {
      ok: true;
      /** The IR file's text, in the same form `html2lvgl --export-ir` writes. */
      text: string;
      /** How many separate edits the sidecar holds, all of which are in the text. */
      edits: number;
      /** Edits that could not be applied and were left out (the same ones the converter reports), one message each. */
      skipped: string[];
    }
  | { ok: false; message: string; errors: string[] };

/**
 * The page's IR with the sidecar's edits applied: added widgets, moves, attribute changes and removals become part of
 * the tree, so the result needs no sidecar. It is the very tree the converter builds (`applyOverrides` is the converter's
 * own function, imported, not copied), so `html2lvgl --from-ir` on the file gives the same output as the page with the
 * sidecar. The input is not changed. Never throws: a sidecar or result that does not hold up is `{ ok: false }` with why.
 */
export function editedIr(ir: IrDocument, sidecar: SidecarOverrides): EditedIr {
  const checked = validateOverrides(sidecar);
  if (!checked.ok) return { ok: false, message: 'the edits are not a valid sidecar, so they cannot be applied to the page', errors: checked.errors };
  const skipped: string[] = [];
  let view: StructureNode;
  try {
    view = applyOverrides(ir.view as unknown as StructureNode, sidecar, { diagnostics: { add: (entry: object) => skipped.push(String((entry as { message?: unknown }).message ?? 'an edit was skipped')) } });
  } catch (err) {
    return { ok: false, message: `the edits could not be applied: ${err instanceof Error ? err.message : String(err)}`, errors: [] };
  }
  const document: IrDocument = { ...ir, view: view as unknown as IrDocument['view'] };
  const valid = validateIr(document);
  if (!valid.ok) return { ok: false, message: 'the page with its edits is not a valid IR', errors: valid.errors };
  return { ok: true, text: stringifyIr(document), edits: countEdits(sidecar), skipped };
}
