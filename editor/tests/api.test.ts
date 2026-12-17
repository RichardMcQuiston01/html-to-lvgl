import { describe, expect, it } from 'vitest';
import { checkHealth, fetchFontBytes, fetchFonts, fetchRegistry, fetchSidecar, renderIr, saveSidecar } from '../src/lib/api';
import type { IrDocument } from '../src/lib/types';

const ir = { format: 'html2lvgl-ir', irVersion: 1, name: 'x', view: { tag: 'view', attrs: {}, children: [] } } as unknown as IrDocument;

/** A fetch that answers with a fixed response and records the request. */
function fakeFetch(status: number, body: unknown, seen: { url?: string; init?: RequestInit } = {}): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    seen.url = url;
    if (init !== undefined) seen.init = init;
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
}

describe('renderIr', () => {
  it('posts the IR (and size) and returns the render', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const body = { ok: true, width: 320, height: 240, cached: false, diagnostics: [], boxes: [], png: 'AAAA' };
    const result = await renderIr(ir, { width: 320, height: 240 }, { fetchFn: fakeFetch(200, body, seen) });
    expect(result).toEqual({ ok: true, value: body });
    expect(seen.url).toBe('/api/render?format=json');
    expect(JSON.parse(String(seen.init?.body))).toEqual({ ir, size: { width: 320, height: 240 } });
  });

  it('keeps the API error code and every listed problem', async () => {
    const body = { ok: false, code: 'invalid_ir', message: 'invalid IR: 2 problems', errors: ['a', 'b'] };
    const result = await renderIr(ir, undefined, { fetchFn: fakeFetch(422, body) });
    expect(result).toEqual({ ok: false, failure: { code: 'invalid_ir', message: 'invalid IR: 2 problems', errors: ['a', 'b'], status: 422 } });
  });

  it('says how to start the preview API when nothing answers', async () => {
    const refuse = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    const result = await renderIr(ir, undefined, { fetchFn: refuse });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('preview_api_unreachable');
      expect(result.failure.message).toMatch(/html2lvgl --preview-api/);
    }
  });

  it('treats a proxy error page as unreachable, not as a broken response', async () => {
    const result = await renderIr(ir, undefined, { fetchFn: fakeFetch(502, 'Bad Gateway') });
    expect(result.ok === false && result.failure.code).toBe('preview_api_unreachable');
  });

  it('rejects a render response without a picture', async () => {
    const result = await renderIr(ir, undefined, { fetchFn: fakeFetch(200, { ok: true }) });
    expect(result.ok === false && result.failure.code).toBe('invalid_response');
  });

  it('reports a cancelled request as aborted', async () => {
    const abort = (async () => { throw new DOMException('x', 'AbortError'); }) as unknown as typeof fetch;
    const result = await renderIr(ir, undefined, { fetchFn: abort });
    expect(result.ok === false && result.failure.code).toBe('aborted');
  });
});

describe('fetchRegistry and checkHealth', () => {
  it('fetch the registry and the health', async () => {
    expect(await fetchRegistry({ fetchFn: fakeFetch(200, { schemaVersion: 1, components: [], widgets: [] }) })).toMatchObject({ ok: true });
    expect(await checkHealth({ fetchFn: fakeFetch(200, { ok: true }) })).toEqual({ ok: true, value: { ok: true } });
  });
});

describe('sidecar calls', () => {
  const sidecar = { version: 1 as const, nodes: { card: { attrs: { width: 200 } } } };

  it('renderIr sends the sidecar only when there is one', async () => {
    const seen: { init?: RequestInit } = {};
    const body = { ok: true, width: 1, height: 1, cached: false, diagnostics: [], boxes: [], png: 'A' };
    await renderIr(ir, undefined, { sidecar, fetchFn: fakeFetch(200, body, seen) });
    expect(JSON.parse(String(seen.init?.body))).toEqual({ ir, sidecar });
    await renderIr(ir, undefined, { fetchFn: fakeFetch(200, body, seen) });
    expect(JSON.parse(String(seen.init?.body))).toEqual({ ir });
  });

  it('fetchSidecar returns the stored sidecar, or null when there is no file yet', async () => {
    const seen: { url?: string } = {};
    expect(await fetchSidecar('my page', { fetchFn: fakeFetch(200, { ok: true, exists: true, sidecar }, seen) })).toEqual({ ok: true, value: { exists: true, sidecar } });
    expect(seen.url).toBe('/api/sidecar/my%20page');
    expect(await fetchSidecar('p', { fetchFn: fakeFetch(200, { ok: true, exists: false, sidecar: null }) })).toEqual({ ok: true, value: { exists: false, sidecar: null } });
  });

  it('fetchSidecar passes on workspace_not_configured so the editor can turn saving off', async () => {
    const body = { ok: false, code: 'workspace_not_configured', message: 'start with --workspace' };
    const result = await fetchSidecar('p', { fetchFn: fakeFetch(501, body) });
    expect(result.ok === false && result.failure.code).toBe('workspace_not_configured');
  });

  it('saveSidecar PUTs the sidecar and keeps the API problems on failure', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    expect(await saveSidecar('page', sidecar, { fetchFn: fakeFetch(200, { ok: true, file: 'page.lvgl.json', bytes: 9 }, seen) })).toEqual({ ok: true, value: { file: 'page.lvgl.json' } });
    expect(seen.init?.method).toBe('PUT');
    expect(JSON.parse(String(seen.init?.body))).toEqual({ sidecar });
    const bad = { ok: false, code: 'sidecar_invalid', message: 'not a valid sidecar', errors: ['nodes.card.remove must be a boolean'] };
    const result = await saveSidecar('page', sidecar, { fetchFn: fakeFetch(422, bad) });
    expect(result.ok === false && result.failure.errors).toEqual(['nodes.card.remove must be a boolean']);
  });
});

describe('fetchFonts', () => {
  it('lists the fonts and ignores anything malformed in the list', async () => {
    const seen: { url?: string } = {};
    const body = { ok: true, fonts: [{ key: 'liberation_28', bytes: 120 }, { key: 7 }, null, { key: 'mono_12', bytes: 90 }] };
    const result = await fetchFonts({ fetchFn: fakeFetch(200, body, seen) });
    expect(result).toEqual({ ok: true, value: [{ key: 'liberation_28', bytes: 120 }, { key: 'mono_12', bytes: 90 }] });
    expect(seen.url).toBe('/api/fonts');
  });

  it('is an empty list when the server has none', async () => {
    expect(await fetchFonts({ fetchFn: fakeFetch(200, { ok: true, fonts: [] }) })).toEqual({ ok: true, value: [] });
  });

  it('says so when the response has no list, and when the API cannot be reached', async () => {
    const odd = await fetchFonts({ fetchFn: fakeFetch(200, { ok: true }) });
    expect(odd.ok).toBe(false);
    if (!odd.ok) expect(odd.failure.code).toBe('invalid_response');
    const down = await fetchFonts({ fetchFn: (async () => { throw new TypeError('connection refused'); }) as unknown as typeof fetch });
    expect(down.ok).toBe(false);
    if (!down.ok) expect(down.failure.code).toBe('preview_api_unreachable');
  });
});

describe('fetchFontBytes', () => {
  it('returns the raw bytes of a font, asking for it by an encoded key', async () => {
    const seen: { url?: string } = {};
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252]);
    const fetchFn = (async (url: string) => {
      seen.url = url;
      return new Response(bytes, { status: 200 });
    }) as unknown as typeof fetch;
    const result = await fetchFontBytes('a b', { fetchFn });
    expect(result.ok).toBe(true);
    if (result.ok) expect(Array.from(result.value)).toEqual(Array.from(bytes));
    expect(seen.url).toBe('/api/fonts/a%20b');
  });

  it('keeps the server\'s code and message when the font is not there', async () => {
    const result = await fetchFontBytes('nope_28', { fetchFn: fakeFetch(404, { ok: false, code: 'font_not_found', message: 'no font "nope_28" in the fonts directory' }) });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure).toMatchObject({ code: 'font_not_found', status: 404, message: 'no font "nope_28" in the fonts directory' });
  });

  it('reports a failure that is not JSON by its status', async () => {
    const result = await fetchFontBytes('x_1', { fetchFn: fakeFetch(502, 'Bad Gateway') });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.failure.status).toBe(502);
  });
});

describe('a host with no preview API behind /api', () => {
  const notFoundPage = '<h1>404 Not Found</h1>';
  const indexPage = '<!doctype html><html><body><div id="root"></div></body></html>';

  it('treats a static host\'s 404 page as no preview API, for every call', async () => {
    const fetchFn = fakeFetch(404, notFoundPage);
    for (const result of [await checkHealth({ fetchFn }), await fetchSidecar('page', { fetchFn }), await fetchFonts({ fetchFn }), await renderIr(ir, undefined, { fetchFn })]) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.failure.code).toBe('preview_api_unreachable');
        expect(result.failure.status).toBe(404);
        expect(result.failure.message).toContain('answered like a preview API');
        expect(result.failure.message).toMatch(/html2lvgl --preview-api/);
      }
    }
  });

  it('treats index.html served with 200 for any path (a single-page host) as no preview API, not as a broken response', async () => {
    const result = await checkHealth({ fetchFn: fakeFetch(200, indexPage) });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure.code).toBe('preview_api_unreachable');
      expect(result.failure.status).toBe(200);
    }
  });

  it('still reports a real API\'s JSON error as that error', async () => {
    const result = await fetchSidecar('page', { fetchFn: fakeFetch(501, { ok: false, code: 'workspace_not_configured', message: 'saving needs a workspace directory' }) });
    expect(result.ok === false && result.failure.code).toBe('workspace_not_configured');
  });
});
