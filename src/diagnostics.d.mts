/** Types for diagnostics.mjs: the part the editor reads (a sink that collects what the converter reports). */
import type { DiagnosticsSink } from './overrides-structure.mjs';

export interface Diagnostic {
  code: string;
  message: string;
  severity: 'error' | 'warning' | 'info';
  fix?: string;
}

export interface Diagnostics extends DiagnosticsSink {
  list(): Diagnostic[];
}

export function createDiagnostics(): Diagnostics;
