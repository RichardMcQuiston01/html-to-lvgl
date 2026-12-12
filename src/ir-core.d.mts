/** Types for ir-core.mjs, which the editor imports to run the conversion in the browser. */
import type { StructureNode } from './overrides-structure.mjs';

/** What `importIr()` returns: the validated IR with the fields the emitters read. */
export interface ImportedIr {
  name: string;
  screenMode: boolean;
  view: StructureNode;
  [key: string]: unknown;
}

export class IrError extends Error {
  errors: string[];
}

/** The IR as the file `--export-ir` writes: two-space JSON and a final newline. */
export const stringifyIr: (ir: unknown) => string;
export function validateIr(ir: unknown): { ok: boolean; errors: string[] };
/** Parse (a string or an object) and validate an IR. Throws IrError listing every problem. */
export function importIr(json: unknown): ImportedIr;
export function emitFromIr(
  ir: ImportedIr,
  options?: { formats?: string[]; view?: StructureNode },
): { files: Record<string, string>; components: string[] };
