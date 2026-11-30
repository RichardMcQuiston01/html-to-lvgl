import { emitFromIr, importIr, IrError, validateIr, type ImportedIr } from '../../../src/ir-core.mjs';
import { applyOverrides, validateOverrides } from '../../../src/overrides-core.mjs';
import { createDiagnostics } from '../../../src/diagnostics.mjs';
import type { StructureNode } from '../../../src/overrides-structure.mjs';
import type { Renderer } from './renderer';
import type { ApiFailure, ApiResult, RenderDiagnostic, RenderResponse, Size, WidgetBox } from './types';

/** The largest picture LVGL's render path is built for; the native render program enforces the same limit. */
const MAX_SIDE = 4096;

/** A component file name is a plain identifier; the preview API checks the same before it writes one. */
const COMPONENT_FILE = /^[A-Za-z0-9_-]+\.xml$/;

/** What the engine gives back for one page. */
export type EngineRender = { ok: true; rgba: Uint8ClampedArray; boxesJson: string } | { ok: false; message: string };

/**
 * LVGL compiled to WebAssembly, as the renderer needs it (`spike/wasm/api.c`).
 * Kept this small so a test can stand in for the real module.
 */
export interface WasmEngine {
  /** Register a component XML (replacing an earlier one of that name). Returns an error message, or null. */
  stageComponent(name: string, xml: string): string | null;
  /** Render a page. Throws when the module aborted (an LVGL assertion), after which the engine cannot be used. */
  render(pageName: string, xml: string, size: Size): EngineRender;
}

/** The parts of the Emscripten module `createLvglEngine` uses. */
export interface LvglModule {
  cwrap(name: string, returnType: 'number' | null, argumentTypes: string[]): (...args: number[]) => number;
  stringToNewUTF8(text: string): number;
  UTF8ToString(pointer: number): string;
  HEAPU8: Uint8Array;
  _free(pointer: number): void;
}

/** Wrap the Emscripten module (see spike/wasm/api.c for what each export does). */
export function createLvglEngine(module: LvglModule): WasmEngine {
  const stageComponentExport = module.cwrap('stage_component', 'number', ['number', 'number']);
  const renderPageExport = module.cwrap('render_page', 'number', ['number', 'number', 'number', 'number', 'number']);
  const pixelsExport = module.cwrap('pixels', 'number', []);
  const boxesExport = module.cwrap('boxes_json', 'number', []);
  const lastErrorExport = module.cwrap('last_error', 'number', []);

  /** Pass strings into the module's memory for one call, and free them after, however the call ends. */
  const withStrings = <T>(texts: string[], use: (pointers: number[]) => T): T => {
    const pointers: number[] = [];
    try {
      for (const text of texts) pointers.push(module.stringToNewUTF8(text));
      return use(pointers);
    } finally {
      for (const pointer of pointers) module._free(pointer);
    }
  };

  return {
    stageComponent(name: string, xml: string): string | null {
      const status: number = withStrings([name, xml], ([namePointer, xmlPointer]) => stageComponentExport(namePointer!, xmlPointer!));
      return status === 0 ? null : module.UTF8ToString(lastErrorExport()) || `could not register the component ${name}`;
    },
    render(pageName: string, xml: string, size: Size): EngineRender {
      const status: number = withStrings([pageName, xml, ''], ([namePointer, xmlPointer, clickPointer]) =>
        renderPageExport(namePointer!, xmlPointer!, size.width, size.height, clickPointer!),
      );
      if (status !== 0) return { ok: false, message: module.UTF8ToString(lastErrorExport()) || 'LVGL could not render the page' };
      const start: number = pixelsExport();
      // Copy out of the module's memory: it is reused (and can move) on the next render.
      const rgba = new Uint8ClampedArray(module.HEAPU8.slice(start, start + size.width * size.height * 4));
      return { ok: true, rgba, boxesJson: module.UTF8ToString(boxesExport()) };
    },
  };
}

export interface WasmRendererDeps {
  /** Create the engine. Called again after an engine failure, so one bad render does not end the session. */
  loadEngine(): Promise<WasmEngine>;
  /** The picture as base64 PNG (without a `data:` prefix), as the preview API returns it. */
  toPng(rgba: Uint8ClampedArray, size: Size): Promise<string>;
}

const failure = (code: string, message: string, errors: string[] = []): ApiResult<RenderResponse> => ({
  ok: false,
  failure: { code, message, errors, status: 0 } satisfies ApiFailure,
});

/** Every `name` attribute in a view, depth first. */
function viewNames(node: StructureNode, names: Set<string> = new Set()): Set<string> {
  const name = node.attrs['name'];
  if (typeof name === 'string') names.add(name);
  for (const child of node.children) viewNames(child, names);
  return names;
}

/** The boxes LVGL reported, limited to the IR's own names (LVGL also names the component's wrapper). */
function parseBoxes(boxesJson: string, names: Set<string>): WidgetBox[] | null {
  let document: unknown;
  try {
    document = JSON.parse(boxesJson);
  } catch {
    return null;
  }
  const boxes = (document as { boxes?: unknown } | null)?.boxes;
  if (!Array.isArray(boxes)) return null;
  return boxes.filter((box): box is WidgetBox => box !== null && typeof box === 'object' && typeof (box as WidgetBox).name === 'string' && names.has((box as WidgetBox).name));
}

/**
 * The renderer that runs entirely in the page: the converter's own IR, sidecar
 * and XML code (the same modules `--from-ir` uses), then LVGL compiled to
 * WebAssembly. No preview API and no native binary are involved, and the
 * pictures are byte-identical to the render program's (spike/wasm/README.md).
 *
 * It does not read host files, so the preview API's check that an IR names no
 * file path has nothing to guard here: the module has no file system.
 */
export function createWasmRenderer(deps: WasmRendererDeps): Renderer {
  let engine: Promise<WasmEngine> | null = null;
  const getEngine = (): Promise<WasmEngine> => {
    engine ??= deps.loadEngine().catch((err: unknown) => {
      engine = null; // try again next time
      throw err;
    });
    return engine;
  };

  return {
    engine: 'wasm',
    async render(ir, size, options = {}): Promise<ApiResult<RenderResponse>> {
      // A function, not a value: the signal can fire during any of the awaits below.
      const isAborted = (): boolean => options.signal?.aborted === true;
      if (!Number.isInteger(size.width) || !Number.isInteger(size.height) || size.width < 1 || size.height < 1 || size.width > MAX_SIDE || size.height > MAX_SIDE) {
        return failure('size_unsupported', `size ${size.width}x${size.height} is outside 1..${MAX_SIDE} in each dimension`);
      }
      const validation = validateIr(ir);
      if (!validation.ok) return failure('invalid_ir', `invalid IR: ${validation.errors.join('; ')}`, validation.errors);
      if (options.sidecar !== undefined) {
        const checked = validateOverrides(options.sidecar);
        if (!checked.ok) return failure('invalid_sidecar', `invalid sidecar: ${checked.errors.join('; ')}`, checked.errors);
      }

      // The sidecar is applied to the tree first, exactly as `--from-ir` does, then the XML is emitted from the result.
      let imported: ImportedIr;
      try {
        imported = importIr(ir);
      } catch (err) {
        if (err instanceof IrError) return failure('invalid_ir', err.message, err.errors);
        throw err;
      }
      const diagnostics = createDiagnostics();
      const view = options.sidecar === undefined ? imported.view : applyOverrides(imported.view, options.sidecar, { diagnostics });
      const { files } = emitFromIr(imported, { formats: ['xml'], view });
      const pageFile = `${imported.name}.xml`;

      if (isAborted()) return failure('aborted', 'the request was cancelled');
      let loaded: WasmEngine;
      try {
        loaded = await getEngine();
      } catch (err) {
        return failure('wasm_unavailable', `the WebAssembly renderer could not be loaded: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (isAborted()) return failure('aborted', 'the request was cancelled');

      let result: EngineRender;
      try {
        for (const [fileName, text] of Object.entries(files)) {
          if (fileName === pageFile || fileName === 'globals.xml') continue; // subjects only matter for C and Python
          if (!COMPONENT_FILE.test(fileName)) return failure('invalid_ir', `component file name "${fileName}" is not a plain identifier`);
          const problem = loaded.stageComponent(fileName.replace(/\.xml$/, ''), text);
          if (problem !== null) return failure('render_failed', problem);
        }
        const pageXml = files[pageFile];
        if (pageXml === undefined) return failure('render_failed', `the converter produced no ${pageFile}`);
        result = loaded.render(imported.name, pageXml, size);
      } catch (err) {
        // An LVGL assertion aborts the module for good; start a fresh one on the next render.
        engine = null;
        return failure('render_failed', `the WebAssembly renderer stopped (${err instanceof Error ? err.message : String(err)}); it restarts on the next render`);
      }
      if (!result.ok) return failure('render_failed', result.message);
      if (isAborted()) return failure('aborted', 'the request was cancelled');

      const png = await deps.toPng(result.rgba, size);
      const reported: RenderDiagnostic[] = diagnostics.list().map((entry) => ({ level: entry.severity === 'error' ? 'error' : 'warning', message: entry.message }));
      const boxes = parseBoxes(result.boxesJson, viewNames(view));
      return { ok: true, value: { ok: true, width: size.width, height: size.height, cached: false, diagnostics: reported, boxes, png } };
    },
  };
}

/** The picture as base64 PNG, through a canvas. Browser only. */
export async function canvasToPng(rgba: Uint8ClampedArray, size: Size): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('the browser gave no 2D canvas context');
  context.putImageData(new ImageData(new Uint8ClampedArray(rgba), size.width, size.height), 0, 0);
  const dataUrl = canvas.toDataURL('image/png');
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}

/** Where the WebAssembly files are served from, relative to the page (the editor's `public/wasm/`). */
const WASM_SCRIPT = 'wasm/lvgl_preview.js';

/**
 * Load the WebAssembly renderer from the files the editor serves. Rejects when
 * they are not there (the build step is optional) or the browser cannot run them.
 */
export async function loadWasmRenderer(baseHref: string = document.baseURI): Promise<Renderer> {
  if (typeof WebAssembly !== 'object') throw new Error('this browser has no WebAssembly support');
  const scriptUrl = new URL(WASM_SCRIPT, baseHref).href;
  const BUILD_HINT = 'build it with `npm run build:wasm` in editor/ (needs Emscripten), then rebuild or restart the editor';
  const loadEngine = async (): Promise<WasmEngine> => {
    let imported: { default?: () => Promise<LvglModule> };
    try {
      // A computed URL: the file is served as-is from public/, not bundled, so the bundler must not look at it.
      imported = (await import(/* @vite-ignore */ scriptUrl)) as { default?: () => Promise<LvglModule> };
    } catch (err) {
      throw new Error(`${scriptUrl} could not be loaded (${err instanceof Error ? err.message : String(err)}); ${BUILD_HINT}`);
    }
    if (typeof imported.default !== 'function') throw new Error(`${scriptUrl} is not the LVGL module; ${BUILD_HINT}`);
    return createLvglEngine(await imported.default());
  };
  // Load once now, to learn whether it works at all; the renderer uses this instance first and loads a fresh one only after a failure.
  let preloaded: WasmEngine | null = await loadEngine();
  return createWasmRenderer({
    loadEngine: async (): Promise<WasmEngine> => {
      if (preloaded !== null) {
        const first: WasmEngine = preloaded;
        preloaded = null;
        return first;
      }
      return loadEngine();
    },
    toPng: canvasToPng,
  });
}
