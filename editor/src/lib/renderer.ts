import { renderIr, type RenderOptions } from './api';
import type { ApiResult, FontData, IrDocument, RenderResponse, SidecarOverrides, Size } from './types';

/** Which engine drew the picture. */
export type RendererEngine = 'wasm' | 'api';

export interface RenderRequestOptions {
  /** Overrides applied to the IR before it is rendered (the page's own `.lvgl.json`, edited). */
  sidecar?: SidecarOverrides;
  /** A newer request cancels the one in flight. */
  signal?: AbortSignal;
}

/**
 * Turns an IR (plus the sidecar's edits) into a picture and the box of every
 * named widget. The editor never learns which engine does it: the preview API's
 * LVGL render program, or LVGL compiled to WebAssembly in the page. Both return
 * the same `RenderResponse`, and a failure comes back as `{ ok: false }`, never
 * as a thrown error.
 */
export interface Renderer {
  readonly engine: RendererEngine;
  render(ir: IrDocument, size: Size, options?: RenderRequestOptions): Promise<ApiResult<RenderResponse>>;
  /**
   * The converted fonts the page may use, for a renderer that has to be given
   * them (the WebAssembly one). The preview API's render program reads them from
   * its own `--fonts` directory, so the API renderer has no use for this.
   */
  setFonts?(fonts: readonly FontData[]): void;
}

/** The renderer that asks the preview API (`POST /render`), which runs the native LVGL render program. */
export function createApiRenderer(apiOptions: Pick<RenderOptions, 'baseUrl' | 'fetchFn'> = {}): Renderer {
  return {
    engine: 'api',
    render: (ir, size, options = {}) =>
      renderIr(ir, size, {
        ...apiOptions,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.sidecar === undefined ? {} : { sidecar: options.sidecar }),
      }),
  };
}

/** What the person asked for with `?engine=`: a specific engine, or whichever works. */
export type EnginePreference = 'auto' | 'wasm' | 'api';

/** Read `?engine=api|wasm` from a query string; anything else means `auto`. */
export function readEnginePreference(search: string): EnginePreference {
  const value = new URLSearchParams(search).get('engine');
  return value === 'wasm' || value === 'api' ? value : 'auto';
}

/** The outcome of choosing a renderer: the renderer, and why the WebAssembly one was not used when it was not. */
export interface RendererChoice {
  renderer: Renderer;
  /** False when the engine that was asked for could not be loaded and every render will fail with the reason. */
  usable: boolean;
  /** Set when WebAssembly was preferred or tried and not used; shown to the person, since it is not obvious. */
  note: string | null;
}

/**
 * Pick the renderer. `auto` uses WebAssembly when its files are being served
 * and falls back to the preview API when they are not; `wasm` never falls back
 * (a missing build is then a visible failure, which is what a test of the
 * WebAssembly path wants); `api` never tries WebAssembly.
 *
 * @param loadWasm Resolves to a renderer, or rejects with why it cannot be used (missing files, no WebAssembly support).
 */
export async function chooseRenderer(preference: EnginePreference, loadWasm: () => Promise<Renderer>, apiRenderer: Renderer): Promise<RendererChoice> {
  if (preference === 'api') return { renderer: apiRenderer, usable: true, note: null };
  try {
    return { renderer: await loadWasm(), usable: true, note: null };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    if (preference === 'wasm') {
      return {
        renderer: failingRenderer(`the WebAssembly renderer was requested (?engine=wasm) but could not be loaded: ${reason}`),
        usable: false,
        note: `WebAssembly renderer unavailable: ${reason}`,
      };
    }
    return { renderer: apiRenderer, usable: true, note: `using the preview API's render program: ${reason}` };
  }
}

/** A renderer that fails every render with `message`, so a requested-but-missing engine is reported on the canvas. */
function failingRenderer(message: string): Renderer {
  return {
    engine: 'wasm',
    render: () => Promise.resolve({ ok: false, failure: { code: 'wasm_unavailable', message, errors: [], status: 0 } }),
  };
}
