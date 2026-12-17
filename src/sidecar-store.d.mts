/** Types for sidecar-store.mjs (Node only), which the editor's tests import to compare a downloaded sidecar with the server's file. */
export const SIDECAR_NAME: RegExp;
export function writeSidecar(directory: string, name: string, sidecar: unknown): { ok: true; file: string; bytes: number } | { ok: false; code: string; message: string; errors?: string[] };
export function readSidecar(directory: string, name: string): { ok: true; exists: boolean; sidecar: unknown } | { ok: false; code: string; message: string; errors?: string[] };
