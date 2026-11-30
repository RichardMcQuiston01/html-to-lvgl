import { describe, expect, it } from 'vitest';
import { chooseRenderer, createApiRenderer, readEnginePreference, type Renderer } from '../src/lib/renderer';
import type { IrDocument } from '../src/lib/types';

const wasmRenderer: Renderer = { engine: 'wasm', render: () => Promise.reject(new Error('not used')) };
const apiRenderer: Renderer = { engine: 'api', render: () => Promise.reject(new Error('not used')) };

describe('readEnginePreference', () => {
  it('reads ?engine=wasm and ?engine=api, and treats anything else as auto', () => {
    expect(readEnginePreference('?engine=wasm')).toBe('wasm');
    expect(readEnginePreference('?x=1&engine=api')).toBe('api');
    expect(readEnginePreference('')).toBe('auto');
    expect(readEnginePreference('?engine=gpu')).toBe('auto');
  });
});

describe('chooseRenderer', () => {
  it('auto uses WebAssembly when it loads', async () => {
    const choice = await chooseRenderer('auto', () => Promise.resolve(wasmRenderer), apiRenderer);
    expect(choice).toEqual({ renderer: wasmRenderer, usable: true, note: null });
  });

  it('auto falls back to the preview API, and says why', async () => {
    const choice = await chooseRenderer('auto', () => Promise.reject(new Error('/wasm/lvgl_preview.js is not the LVGL module')), apiRenderer);
    expect(choice.renderer).toBe(apiRenderer);
    expect(choice.usable).toBe(true);
    expect(choice.note).toContain('is not the LVGL module');
  });

  it('api never tries WebAssembly', async () => {
    let tried = false;
    const choice = await chooseRenderer('api', () => { tried = true; return Promise.resolve(wasmRenderer); }, apiRenderer);
    expect(choice.renderer).toBe(apiRenderer);
    expect(tried).toBe(false);
  });

  it('wasm does not fall back: a missing build is a visible failure on the canvas', async () => {
    const choice = await chooseRenderer('wasm', () => Promise.reject(new Error('no build')), apiRenderer);
    expect(choice.renderer).not.toBe(apiRenderer);
    expect(choice.usable).toBe(false);
    expect(choice.note).toContain('no build');
    const result = await choice.renderer.render({} as IrDocument, { width: 1, height: 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('wasm_unavailable');
      expect(result.failure.message).toContain('?engine=wasm');
      expect(result.failure.message).toContain('no build');
    }
  });
});

describe('createApiRenderer', () => {
  it('sends the IR, size and sidecar to the preview API', async () => {
    let body: unknown;
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ ok: true, width: 1, height: 1, cached: false, diagnostics: [], boxes: [], png: 'AA' }), { status: 200 });
    }) as unknown as typeof fetch;
    const ir = { name: 'x' } as unknown as IrDocument;
    const result = await createApiRenderer({ fetchFn }).render(ir, { width: 1, height: 1 }, { sidecar: { version: 1, nodes: {} } });
    expect(result.ok).toBe(true);
    expect(body).toEqual({ ir, size: { width: 1, height: 1 }, sidecar: { version: 1, nodes: {} } });
    expect(createApiRenderer().engine).toBe('api');
  });
});
