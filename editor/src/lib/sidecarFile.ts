import { requiredVersion, validateOverrides } from '../../../src/overrides-core.mjs';
import type { SidecarOverrides } from './types';

/**
 * A sidecar as a file the person keeps: what the editor's Download button writes and its Open sidecar button reads.
 * With a preview API the same file is written to its workspace; the text is identical (see the test that compares the
 * two), so a downloaded sidecar is accepted by `html2lvgl --overrides` and `--from-ir` and can be copied next to a page.
 */

/** The largest sidecar file that is read; the preview API's store has the same limit. */
export const MAX_SIDECAR_BYTES: number = 2 * 1024 * 1024;

/** `<page>.lvgl.json`, the name the converter looks for next to a page. */
export const sidecarFileName = (pageName: string): string => `${pageName}.lvgl.json`;

/** The sidecar as file text: `version` first (the lowest that fits), two-space indent, a final newline. */
export function sidecarToText(sidecar: SidecarOverrides): string {
  const { version: _ignored, ...rest } = sidecar;
  return `${JSON.stringify({ version: requiredVersion(sidecar), ...rest }, null, 2)}\n`;
}

/** What reading a sidecar file gives: the sidecar, or what is wrong with the file, in terms a person can act on. */
export type ParsedSidecar = { ok: true; sidecar: SidecarOverrides } | { ok: false; message: string; errors: string[] };

/** Read sidecar file text. Never throws; every problem with the document is listed, as `validateOverrides` finds them. */
export function parseSidecarText(text: string, fileName: string): ParsedSidecar {
  const bytes: number = new TextEncoder().encode(text).length;
  if (bytes > MAX_SIDECAR_BYTES) {
    return { ok: false, message: `${fileName} is ${bytes} bytes, over the ${MAX_SIDECAR_BYTES}-byte limit for a sidecar`, errors: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    const reason: string = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `${fileName} is not valid JSON: ${reason}`, errors: [] };
  }
  const checked = validateOverrides(parsed);
  if (!checked.ok) {
    return { ok: false, message: `${fileName} is not a valid sidecar`, errors: checked.errors };
  }
  return { ok: true, sidecar: parsed as SidecarOverrides };
}
