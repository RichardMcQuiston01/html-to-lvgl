import { emitFromIr, importIr, IrError, validateIr, type ImportedIr } from '../../../src/ir-core.mjs';
import { applyOverrides, validateOverrides } from '../../../src/overrides-core.mjs';
import { createDiagnostics } from '../../../src/diagnostics.mjs';
import type { StructureNode } from '../../../src/overrides-structure.mjs';
import type { Renderer } from './renderer';
import type { ApiFailure, ApiResult, FontData, RenderDiagnostic, RenderResponse, Size, WidgetBox } from './types';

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
  /**
   * Register a converted font (lv_font_conv `.bin` bytes) under the name the XML uses. LVGL cannot replace a
   * registered font, so a font is staged once per engine. Returns an error message, or null.
   */
  stageFont(name: string, data: Uint8Array): string | null;
  /** Render a page. Throws when the module aborted (an LVGL assertion), after which the engine cannot be used. */
  render(pageName: string, xml: string, size: Size): EngineRender;
}

/** The parts of the Emscripten module `createLvglEngine` uses. */
export interface LvglModule {
  cwrap(name: string, returnType: 'number' | null, argumentTypes: string[]): (...args: number[]) => number;
  stringToNewUTF8(text: string): number;
  UTF8ToString(pointer: number): string;
  HEAPU8: Uint8Array;
  _malloc(size: number): number;
  _free(pointer: number): void;
}

/** Wrap the Emscripten module (see spike/wasm/api.c for what each export does). */
export function createLvglEngine(module: LvglModule): WasmEngine {
  const stageComponentExport = module.cwrap('stage_component', 'number', ['number', 'number']);
  const stageFontExport = module.cwrap('stage_font', 'number', ['number', 'number', 'number']);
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
    stageFont(name: string, data: Uint8Array): string | null {
      const bytes: number = module._malloc(data.length);
      try {
        module.HEAPU8.set(data, bytes); // after the allocation: it can grow (and replace) the module's memory
        const status: number = withStrings([name], ([namePointer]) => stageFontExport(namePointer!, bytes, data.length));
        return status === 0 ? null : module.UTF8ToString(lastErrorExport()) || `could not load the font ${name}`;
      } finally {
        module._free(bytes);
      }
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

/** A cheap fingerprint of a font's bytes (length and FNV-1a), to tell whether a font changed since it was staged. */
export function fontSignature(data: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const byte of data) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${data.length}:${hash.toString(16)}`;
}

/** An engine and the fonts staged in it (key to signature), which are lost with it. */
interface Instance {
  engine: WasmEngine;
  staged: Map<string, string>;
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
  let instance: Promise<Instance> | null = null;
  let wantedFonts: readonly FontData[] = [];
  const getInstance = (): Promise<Instance> => {
    instance ??= deps.loadEngine().then(
      (engine): Instance => ({ engine, staged: new Map() }),
      (err: unknown) => {
        instance = null; // try again next time
        throw err;
      },
    );
    return instance;
  };

  /**
   * The engine with exactly the wanted fonts staged. A new font is staged on the engine in use. A font that
   * changed or went away cannot be replaced inside LVGL, so that case starts a fresh engine and stages all again.
   */
  const readyInstance = async (): Promise<{ ok: true; instance: Instance } | { ok: false; message: string }> => {
    let current = await getInstance();
    const wanted = new Map(wantedFonts.map((font): [string, string] => [font.key, fontSignature(font.data)]));
    const stale = [...current.staged].some(([key, signature]) => wanted.get(key) !== signature);
    if (stale) {
      instance = null;
      current = await getInstance();
    }
    for (const font of wantedFonts) {
      if (current.staged.has(font.key)) continue;
      const problem = current.engine.stageFont(font.key, font.data);
      if (problem !== null) return { ok: false, message: `the font ${font.key} could not be loaded: ${problem}` };
      current.staged.set(font.key, fontSignature(font.data));
    }
    return { ok: true, instance: current };
  };

  return {
    engine: 'wasm',
    setFonts(fonts: readonly FontData[]): void {
      wantedFonts = fonts;
    },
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
        const ready = await readyInstance();
        if (!ready.ok) return failure('render_failed', ready.message);
        loaded = ready.instance.engine;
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
        instance = null;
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

/**
 * The WebAssembly build, when `npm run build:wasm` has put it in `editor/wasm/`. These globs are resolved by the
 * bundler at build time: with the files present they become part of the build (the glue as its own chunk and the
 * `.wasm` as an asset, both with a content hash in the name and a relative URL, so a redeploy is never served from
 * a stale cache and the site works from any path); with no files they are empty and the editor falls back to the
 * preview API. Nothing here depends on where the page is served from.
 */
const glueModules = import.meta.glob<{ default?: (options?: { locateFile?: (path: string) => string }) => Promise<LvglModule> }>('../../wasm/lvgl_preview.js');
const wasmFiles = import.meta.glob<string>('../../wasm/lvgl_preview.wasm', { query: '?url', import: 'default' });

const BUILD_HINT = 'build it with `npm run build:wasm` in editor/ (needs Emscripten), then rebuild or restart the editor';

/**
 * Load the WebAssembly renderer. Rejects when the build was not included (the build step is optional) or the
 * browser cannot run it.
 */
export function loadWasmRenderer(): Promise<Renderer> {
  // One load however many times this is asked (React's development StrictMode runs an effect twice): the module is
  // a 450 KB download and the renderer owns an engine, so a second copy would be pure waste.
  loading ??= loadWasmRendererOnce().catch((err: unknown) => {
    loading = null; // a failure is not remembered: the next call tries again
    throw err;
  });
  return loading;
}

let loading: Promise<Renderer> | null = null;

async function loadWasmRendererOnce(): Promise<Renderer> {
  if (typeof WebAssembly !== 'object') throw new Error('this browser has no WebAssembly support');
  const glueLoader = Object.values(glueModules)[0];
  const wasmLoader = Object.values(wasmFiles)[0];
  if (glueLoader === undefined || wasmLoader === undefined) {
    throw new Error(`this build of the editor does not include the WebAssembly renderer; ${BUILD_HINT}`);
  }
  const loadEngine = async (): Promise<WasmEngine> => {
    let create: ((options?: { locateFile?: (path: string) => string }) => Promise<LvglModule>) | undefined;
    let wasmUrl: string;
    try {
      create = (await glueLoader()).default;
      wasmUrl = await wasmLoader();
    } catch (err) {
      throw new Error(`the WebAssembly renderer could not be loaded (${err instanceof Error ? err.message : String(err)})`);
    }
    if (typeof create !== 'function') throw new Error(`the WebAssembly glue is not the LVGL module; ${BUILD_HINT}`);
    // The glue looks for `lvgl_preview.wasm` next to itself; point it at the hashed asset instead.
    return createLvglEngine(await create({ locateFile: (path) => (path.endsWith('.wasm') ? wasmUrl : path) }));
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
