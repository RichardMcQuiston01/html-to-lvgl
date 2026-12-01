import { describe, expect, it } from 'vitest';
import { EXAMPLE_IR } from '../src/example';
import { createLvglEngine, createWasmRenderer, fontSignature, type EngineRender, type LvglModule, type WasmEngine } from '../src/lib/wasmRenderer';
import type { IrDocument, SidecarOverrides, Size } from '../src/lib/types';

const SIZE: Size = { width: 320, height: 240 };

/** Two instances of one component: the converter extracts `stat_card` and the page uses it twice. */
const componentInstance = (name: string, text: string) => ({
  tag: 'lv_obj',
  attrs: { name, width: 100, height: 50 },
  meta: { component: 'StatCard' },
  children: [{ tag: 'lv_label', attrs: { name: `${name}_label`, text }, children: [] }],
});
const COMPONENTIZED_IR = {
  format: 'html2lvgl-ir',
  irVersion: 1,
  name: 'panel',
  screenMode: false,
  subjects: [],
  assets: [],
  timelines: [],
  view: { tag: 'view', attrs: { name: 'panel', width: 320, height: 240 }, children: [componentInstance('first', 'One'), componentInstance('second', 'Two')] },
} as unknown as IrDocument;

/** A stand-in for LVGL: records what it was given and returns a fixed picture. */
function fakeEngine(overrides: Partial<{ render: (pageName: string, xml: string, size: Size) => EngineRender; stage: (name: string, xml: string) => string | null; stageFont: (name: string) => string | null }> = {}) {
  const calls = { staged: [] as { name: string; xml: string }[], fonts: [] as string[], rendered: [] as { pageName: string; xml: string; size: Size }[] };
  const engine: WasmEngine = {
    stageComponent: (name, xml) => {
      calls.staged.push({ name, xml });
      return overrides.stage?.(name, xml) ?? null;
    },
    stageFont: (name) => {
      calls.fonts.push(name);
      return overrides.stageFont?.(name) ?? null;
    },
    render: (pageName, xml, size) => {
      calls.rendered.push({ pageName, xml, size });
      return (
        overrides.render?.(pageName, xml, size) ?? {
          ok: true,
          rgba: new Uint8ClampedArray(size.width * size.height * 4),
          boxesJson: JSON.stringify({ width: size.width, height: size.height, boxes: [{ name: 'card', x: 1, y: 2, width: 3, height: 4, depth: 1, hidden: false }, { name: 'dashboard_#', x: 0, y: 0, width: 320, height: 240, depth: 0, hidden: false }] }),
        }
      );
    },
  };
  return { engine, calls };
}

const toPng = (): Promise<string> => Promise.resolve('UE5H');

function rendererWith(engine: WasmEngine, loads: { count: number } = { count: 0 }) {
  return createWasmRenderer({
    loadEngine: () => {
      loads.count += 1;
      return Promise.resolve(engine);
    },
    toPng,
  });
}

describe('createWasmRenderer', () => {
  it('renders the example: page XML to the engine, the picture as PNG, and only the IR\'s own boxes', async () => {
    const { engine, calls } = fakeEngine();
    const result = await rendererWith(engine).render(EXAMPLE_IR, SIZE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({ ok: true, width: 320, height: 240, cached: false, png: 'UE5H', diagnostics: [] });
    // `dashboard_#` is LVGL's wrapper for the component, not a node of the IR.
    expect(result.value.boxes?.map((box) => box.name)).toEqual(['card']);
    expect(calls.rendered).toHaveLength(1);
    expect(calls.rendered[0]?.pageName).toBe(EXAMPLE_IR.name);
    expect(calls.rendered[0]?.xml).toContain('<component>');
  });

  it('applies the sidecar before emitting the XML, the way --from-ir does', async () => {
    const { engine, calls } = fakeEngine();
    const sidecar: SidecarOverrides = { version: 1, nodes: { card: { attrs: { style_bg_color: '0x123456' } } } };
    const result = await rendererWith(engine).render(EXAMPLE_IR, SIZE, { sidecar });
    expect(result.ok).toBe(true);
    expect(calls.rendered[0]?.xml).toContain('style_bg_color="0x123456"');
    const plain = fakeEngine();
    await rendererWith(plain.engine).render(EXAMPLE_IR, SIZE);
    expect(plain.calls.rendered[0]?.xml).not.toContain('0x123456');
  });

  it('reports the sidecar\'s own problems as warnings and still renders', async () => {
    const { engine } = fakeEngine();
    const sidecar: SidecarOverrides = { version: 1, nodes: { no_such_widget: { attrs: { width: 10 } } } };
    const result = await rendererWith(engine).render(EXAMPLE_IR, SIZE, { sidecar });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.diagnostics.some((item) => item.level === 'warning' && item.message.includes('no_such_widget'))).toBe(true);
  });

  it('refuses an invalid IR and lists every problem', async () => {
    const { engine, calls } = fakeEngine();
    const result = await rendererWith(engine).render({ nope: true } as unknown as IrDocument, SIZE);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('invalid_ir');
      expect(result.failure.errors.length).toBeGreaterThan(0);
    }
    expect(calls.rendered).toHaveLength(0);
  });

  it('refuses an invalid sidecar before touching the engine', async () => {
    const { engine, calls } = fakeEngine();
    const result = await rendererWith(engine).render(EXAMPLE_IR, SIZE, { sidecar: { version: 7, nodes: {} } as unknown as SidecarOverrides });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.code).toBe('invalid_sidecar');
    expect(calls.rendered).toHaveLength(0);
  });

  it('refuses a size outside 1..4096', async () => {
    const { engine } = fakeEngine();
    for (const size of [{ width: 0, height: 10 }, { width: 5000, height: 10 }, { width: 10.5, height: 10 }]) {
      const result = await rendererWith(engine).render(EXAMPLE_IR, size);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.failure.code).toBe('size_unsupported');
    }
  });

  it('reports a render the engine refused, with LVGL\'s own message', async () => {
    const { engine } = fakeEngine({ render: () => ({ ok: false, message: 'failed to instantiate the page' }) });
    const result = await rendererWith(engine).render(EXAMPLE_IR, SIZE);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toMatchObject({ code: 'render_failed', message: 'failed to instantiate the page' });
  });

  it('registers each component before the page that uses it', async () => {
    const { engine, calls } = fakeEngine();
    const result = await rendererWith(engine).render(COMPONENTIZED_IR, SIZE);
    expect(result.ok).toBe(true);
    expect(calls.staged.map((item) => item.name)).toEqual(['stat_card']);
    expect(calls.rendered[0]?.pageName).toBe('panel');
    expect(calls.rendered[0]?.xml).toContain('<stat_card');
  });

  it('reports a component the engine could not register, and does not render', async () => {
    const { engine, calls } = fakeEngine({ stage: (name) => `cannot register ${name}` });
    const result = await rendererWith(engine).render(COMPONENTIZED_IR, SIZE);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toMatchObject({ code: 'render_failed', message: 'cannot register stat_card' });
    expect(calls.rendered).toHaveLength(0);
  });

  it('starts a fresh engine after one stops (an LVGL assertion aborts the module)', async () => {
    const loads = { count: 0 };
    let first = true;
    const aborting = fakeEngine({ render: () => { if (first) { first = false; throw new RangeError('unreachable executed'); } return { ok: true, rgba: new Uint8ClampedArray(SIZE.width * SIZE.height * 4), boxesJson: '{"boxes":[]}' }; } });
    const renderer = rendererWith(aborting.engine, loads);
    const stopped = await renderer.render(EXAMPLE_IR, SIZE);
    expect(stopped.ok).toBe(false);
    if (!stopped.ok) {
      expect(stopped.failure.code).toBe('render_failed');
      expect(stopped.failure.message).toContain('restarts on the next render');
    }
    const recovered = await renderer.render(EXAMPLE_IR, SIZE);
    expect(recovered.ok).toBe(true);
    expect(loads.count).toBe(2);
  });

  it('loads the engine once and reuses it', async () => {
    const loads = { count: 0 };
    const { engine } = fakeEngine();
    const renderer = rendererWith(engine, loads);
    await renderer.render(EXAMPLE_IR, SIZE);
    await renderer.render(EXAMPLE_IR, SIZE);
    expect(loads.count).toBe(1);
  });

  it('says so when the engine cannot be loaded, and tries again next time', async () => {
    let attempts = 0;
    const { engine } = fakeEngine();
    const renderer = createWasmRenderer({
      loadEngine: () => {
        attempts += 1;
        return attempts === 1 ? Promise.reject(new Error('lvgl_preview.wasm was not found')) : Promise.resolve(engine);
      },
      toPng,
    });
    const failed = await renderer.render(EXAMPLE_IR, SIZE);
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.failure.code).toBe('wasm_unavailable');
      expect(failed.failure.message).toContain('lvgl_preview.wasm was not found');
    }
    expect((await renderer.render(EXAMPLE_IR, SIZE)).ok).toBe(true);
  });

  it('does not render for a request that was cancelled', async () => {
    const { engine, calls } = fakeEngine();
    const controller = new AbortController();
    controller.abort();
    const result = await rendererWith(engine).render(EXAMPLE_IR, SIZE, { signal: controller.signal });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.code).toBe('aborted');
    expect(calls.rendered).toHaveLength(0);
  });
});

describe('fonts', () => {
  const font = (key: string, ...bytes: number[]) => ({ key, data: new Uint8Array(bytes) });

  /** One engine per load, so a test can tell a restage on the same engine from a new engine. */
  function renderer() {
    const engines: ReturnType<typeof fakeEngine>[] = [];
    const created = createWasmRenderer({
      loadEngine: () => {
        const made = fakeEngine();
        engines.push(made);
        return Promise.resolve(made.engine);
      },
      toPng,
    });
    return { created, engines };
  }

  it('stages the fonts before the first render and not again on the next one', async () => {
    const { created, engines } = renderer();
    created.setFonts?.([font('liberation_28', 1, 2, 3), font('mono_12', 4)]);
    await created.render(EXAMPLE_IR, SIZE);
    await created.render(EXAMPLE_IR, SIZE);
    expect(engines).toHaveLength(1);
    expect(engines[0]?.calls.fonts).toEqual(['liberation_28', 'mono_12']);
    expect(engines[0]?.calls.rendered).toHaveLength(2);
  });

  it('stages a font added later on the engine already in use', async () => {
    const { created, engines } = renderer();
    created.setFonts?.([font('a_28', 1)]);
    await created.render(EXAMPLE_IR, SIZE);
    created.setFonts?.([font('a_28', 1), font('b_12', 2)]);
    await created.render(EXAMPLE_IR, SIZE);
    expect(engines).toHaveLength(1);
    expect(engines[0]?.calls.fonts).toEqual(['a_28', 'b_12']);
  });

  it('starts a fresh engine and stages everything again when a font changed, because LVGL cannot replace one', async () => {
    const { created, engines } = renderer();
    created.setFonts?.([font('a_28', 1, 2), font('b_12', 3)]);
    await created.render(EXAMPLE_IR, SIZE);
    created.setFonts?.([font('a_28', 9, 9), font('b_12', 3)]);
    await created.render(EXAMPLE_IR, SIZE);
    expect(engines).toHaveLength(2);
    expect(engines[1]?.calls.fonts).toEqual(['a_28', 'b_12']);
    expect(engines[1]?.calls.rendered).toHaveLength(1);
  });

  it('starts a fresh engine when a font went away, so the old one is not still drawn', async () => {
    const { created, engines } = renderer();
    created.setFonts?.([font('a_28', 1), font('b_12', 2)]);
    await created.render(EXAMPLE_IR, SIZE);
    created.setFonts?.([font('b_12', 2)]);
    await created.render(EXAMPLE_IR, SIZE);
    expect(engines).toHaveLength(2);
    expect(engines[1]?.calls.fonts).toEqual(['b_12']);
  });

  it('keeps the engine when the same fonts are given again, even as new objects', async () => {
    const { created, engines } = renderer();
    created.setFonts?.([font('a_28', 1, 2, 3)]);
    await created.render(EXAMPLE_IR, SIZE);
    created.setFonts?.([font('a_28', 1, 2, 3)]);
    await created.render(EXAMPLE_IR, SIZE);
    expect(engines).toHaveLength(1);
  });

  it('reports a font the engine could not load, by name, and does not render', async () => {
    const bad = fakeEngine({ stageFont: (name) => `cannot load font \`${name}\` from memory` });
    const created = createWasmRenderer({ loadEngine: () => Promise.resolve(bad.engine), toPng });
    created.setFonts?.([font('broken_28', 0)]);
    const result = await created.render(EXAMPLE_IR, SIZE);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('render_failed');
      expect(result.failure.message).toContain('broken_28');
    }
    expect(bad.calls.rendered).toHaveLength(0);
  });

  it('fontSignature tells different bytes apart, including the same length', () => {
    expect(fontSignature(new Uint8Array([1, 2, 3]))).toBe(fontSignature(new Uint8Array([1, 2, 3])));
    expect(fontSignature(new Uint8Array([1, 2, 3]))).not.toBe(fontSignature(new Uint8Array([1, 2, 4])));
    expect(fontSignature(new Uint8Array([1, 2, 3]))).not.toBe(fontSignature(new Uint8Array([1, 2])));
    expect(fontSignature(new Uint8Array([]))).toBe('0:811c9dc5');
  });
});

/** A module that behaves like the Emscripten one, with memory the test controls. */
function fakeModule(): { module: LvglModule; log: string[]; freed: number[]; allocated: number[] } {
  const log: string[] = [];
  const freed: number[] = [];
  const allocated: number[] = [];
  const strings = new Map<number, string>();
  let next = 100;
  const heap = new Uint8Array(4096);
  heap.set([9, 8, 7, 6, 5, 4, 3, 2], 2000);
  const module: LvglModule = {
    HEAPU8: heap,
    _malloc: (size) => { allocated.push(size); return 3000; },
    _free: (pointer) => { freed.push(pointer); },
    stringToNewUTF8: (text) => { next += 10; strings.set(next, text); return next; },
    UTF8ToString: (pointer) => (pointer === 1 ? 'the last error' : pointer === 2 ? '{"boxes":[]}' : strings.get(pointer) ?? ''),
    cwrap: (name) => (...args: number[]): number => {
      log.push(`${name}(${args.map((arg) => strings.get(arg) ?? String(arg)).join(', ')})`);
      if (name === 'pixels') return 2000;
      if (name === 'boxes_json') return 2;
      if (name === 'last_error') return 1;
      return 0;
    },
  };
  return { module, log, freed, allocated };
}

describe('createLvglEngine', () => {
  it('passes strings and the size to the module, copies the picture out, and frees what it allocated', () => {
    const { module, log, freed } = fakeModule();
    const engine = createLvglEngine(module);
    expect(engine.stageComponent('badge', '<component/>')).toBeNull();
    const result = engine.render('page', '<component><view/></component>', { width: 2, height: 1 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Array.from(result.rgba)).toEqual([9, 8, 7, 6, 5, 4, 3, 2]);
      expect(result.boxesJson).toBe('{"boxes":[]}');
      // A copy: changing the module's memory later does not change the picture.
      module.HEAPU8[2000] = 0;
      expect(result.rgba[0]).toBe(9);
    }
    expect(log).toContain('stage_component(badge, <component/>)');
    expect(log.some((line) => line.startsWith('render_page(page, <component><view/></component>, 2, 1'))).toBe(true);
    expect(freed).toHaveLength(2 + 3); // every string handed over was freed
  });

  it('copies a font into the module\'s memory for the call and frees it after', () => {
    const { module, log, freed, allocated } = fakeModule();
    const engine = createLvglEngine(module);
    expect(engine.stageFont('liberation_28', new Uint8Array([7, 8, 9]))).toBeNull();
    expect(allocated).toEqual([3]);
    expect(Array.from(module.HEAPU8.slice(3000, 3003))).toEqual([7, 8, 9]);
    expect(log).toContain('stage_font(liberation_28, 3000, 3)');
    expect(freed).toContain(3000);
  });

  it('turns a non-zero status into the module\'s own message', () => {
    const { module } = fakeModule();
    const failing: LvglModule = { ...module, cwrap: (name) => (): number => (name === 'render_page' || name === 'stage_component' ? 1 : name === 'last_error' ? 1 : 0) };
    const engine = createLvglEngine(failing);
    expect(engine.stageComponent('x', 'y')).toBe('the last error');
    expect(createLvglEngine({ ...failing, cwrap: (name) => (): number => (name === 'stage_font' || name === 'last_error' ? 1 : 0) }).stageFont('f', new Uint8Array([1]))).toBe('the last error');
    expect(engine.render('p', 'q', { width: 1, height: 1 })).toEqual({ ok: false, message: 'the last error' });
  });
});
