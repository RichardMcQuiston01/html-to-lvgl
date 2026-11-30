/** Types for overrides-core.mjs, which the editor imports to apply a sidecar in the browser. */
import type { DiagnosticsSink, StructureNode } from './overrides-structure.mjs';

export const OVERRIDES_VERSION: number;
export const OVERRIDES_VERSION_STRUCTURE: number;
export function requiredVersion(overrides: { structure?: unknown } | null | undefined): number;
export function validateOverrides(value: unknown): { ok: boolean; errors: string[] };
export function applyOverrides(view: StructureNode, overrides: unknown, options?: { diagnostics?: DiagnosticsSink | null; file?: string }): StructureNode;
