import type { ApiFailure, ApiResult, FontInfo, IrDocument, RegistryExport, RenderResponse, SidecarOverrides, Size } from './types';

/**
 * Where the preview API is reached. By default the dev server (and `vite preview`) proxy `/api` to
 * `html2lvgl --preview-api`; set `VITE_API_BASE` when building to put it elsewhere, for example
 * `/tools/editor/api` behind a reverse proxy under a sub-path.
 */
export const DEFAULT_API_BASE: string = (import.meta.env['VITE_API_BASE'] as string | undefined) ?? '/api';

const UNREACHABLE_HINT = 'start it with: html2lvgl --preview-api (default port 8787), or set HTML2LVGL_PREVIEW_URL when starting the editor';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Turn a non-OK response body into a failure, keeping the API's code and its list of problems. */
function failureFromBody(status: number, body: unknown): ApiFailure {
  if (isRecord(body) && typeof body['code'] === 'string') {
    const errors = Array.isArray(body['errors']) ? body['errors'].filter((e): e is string => typeof e === 'string') : [];
    const message = typeof body['message'] === 'string' ? body['message'] : `the preview API answered ${status} (${body['code']})`;
    return { code: body['code'], message, errors, status };
  }
  return { code: 'invalid_response', message: `the preview API answered ${status} with a body that is not an error object`, errors: [], status };
}

/** One request to the preview API. Never throws: every failure comes back as `{ ok: false }`. */
async function call(
  path: string,
  init: RequestInit,
  baseUrl: string,
  fetchFn: typeof fetch,
): Promise<ApiResult<unknown>> {
  let response: Response;
  try {
    response = await fetchFn(`${baseUrl}${path}`, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, failure: { code: 'aborted', message: 'the request was cancelled', errors: [], status: 0 } };
    }
    return {
      ok: false,
      failure: {
        code: 'preview_api_unreachable',
        message: `cannot reach the preview API at ${baseUrl || '/'} (${err instanceof Error ? err.message : String(err)}); ${UNREACHABLE_HINT}`,
        errors: [],
        status: 0,
      },
    };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // Every answer from a real preview API is JSON, so a page is not one: a dev-server proxy with nothing behind it
    // (500 or 502), a static host's 404 page, or a single-page host's index.html served with 200 for any path.
    return {
      ok: false,
      failure: {
        code: 'preview_api_unreachable',
        message: `nothing at ${baseUrl || '/'} answered like a preview API (HTTP ${response.status}, and not JSON); ${UNREACHABLE_HINT}`,
        errors: [],
        status: response.status,
      },
    };
  }
  if (!response.ok) return { ok: false, failure: failureFromBody(response.status, body) };
  return { ok: true, value: body };
}

export interface ApiOptions {
  baseUrl?: string;
  /** For tests; defaults to the global `fetch`. */
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
}

export interface RenderOptions extends ApiOptions {
  /** Overrides applied to the IR before it is rendered (the page's own `.lvgl.json`, edited). */
  sidecar?: SidecarOverrides;
}

/** Render an IR to a picture plus the box of every named widget. */
export async function renderIr(ir: IrDocument, size: Size | undefined, options: RenderOptions = {}): Promise<ApiResult<RenderResponse>> {
  const result = await call(
    '/render?format=json',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ir, ...(size === undefined ? {} : { size }), ...(options.sidecar === undefined ? {} : { sidecar: options.sidecar }) }),
      signal: options.signal ?? null,
    },
    options.baseUrl ?? DEFAULT_API_BASE,
    options.fetchFn ?? fetch,
  );
  if (!result.ok) return result;
  const body = result.value;
  if (!isRecord(body) || typeof body['png'] !== 'string' || typeof body['width'] !== 'number' || typeof body['height'] !== 'number') {
    return { ok: false, failure: { code: 'invalid_response', message: 'the render response is missing the picture or its size', errors: [], status: 200 } };
  }
  return { ok: true, value: body as unknown as RenderResponse };
}

/** The component registry: what the palette and the property panel are built from. */
export async function fetchRegistry(options: ApiOptions = {}): Promise<ApiResult<RegistryExport>> {
  const result = await call('/registry', { signal: options.signal ?? null }, options.baseUrl ?? DEFAULT_API_BASE, options.fetchFn ?? fetch);
  if (!result.ok) return result;
  return { ok: true, value: result.value as RegistryExport };
}

/** Is the preview API answering? */
export async function checkHealth(options: ApiOptions = {}): Promise<ApiResult<{ ok: boolean }>> {
  const result = await call('/health', { signal: options.signal ?? null }, options.baseUrl ?? DEFAULT_API_BASE, options.fetchFn ?? fetch);
  if (!result.ok) return result;
  return { ok: true, value: { ok: isRecord(result.value) && result.value['ok'] === true } };
}

/** A sidecar read from the workspace. `exists` is false when there is no file yet (not an error). */
export interface StoredSidecar {
  exists: boolean;
  sidecar: SidecarOverrides | null;
}

/** Load `<name>.lvgl.json` from the preview API's workspace. A 501 (`workspace_not_configured`) means saving is off. */
export async function fetchSidecar(name: string, options: ApiOptions = {}): Promise<ApiResult<StoredSidecar>> {
  const result = await call(`/sidecar/${encodeURIComponent(name)}`, { signal: options.signal ?? null }, options.baseUrl ?? DEFAULT_API_BASE, options.fetchFn ?? fetch);
  if (!result.ok) return result;
  const body = result.value;
  if (!isRecord(body) || typeof body['exists'] !== 'boolean') {
    return { ok: false, failure: { code: 'invalid_response', message: 'the sidecar response does not say whether the file exists', errors: [], status: 200 } };
  }
  return { ok: true, value: { exists: body['exists'], sidecar: body['exists'] ? (body['sidecar'] as SidecarOverrides) : null } };
}

/** Save `<name>.lvgl.json` in the workspace. The API validates it first and lists every problem on failure. */
export async function saveSidecar(name: string, sidecar: SidecarOverrides, options: ApiOptions = {}): Promise<ApiResult<{ file: string }>> {
  const result = await call(
    `/sidecar/${encodeURIComponent(name)}`,
    { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sidecar }), signal: options.signal ?? null },
    options.baseUrl ?? DEFAULT_API_BASE,
    options.fetchFn ?? fetch,
  );
  if (!result.ok) return result;
  const body = result.value;
  return { ok: true, value: { file: isRecord(body) && typeof body['file'] === 'string' ? body['file'] : `${name}.lvgl.json` } };
}

/** The converted fonts the preview API was given (`--fonts <dir>`); an empty list when it has none. */
export async function fetchFonts(options: ApiOptions = {}): Promise<ApiResult<FontInfo[]>> {
  const result = await call('/fonts', { signal: options.signal ?? null }, options.baseUrl ?? DEFAULT_API_BASE, options.fetchFn ?? fetch);
  if (!result.ok) return result;
  const body = result.value;
  const fonts = isRecord(body) ? body['fonts'] : undefined;
  if (!Array.isArray(fonts)) {
    return { ok: false, failure: { code: 'invalid_response', message: 'the fonts response has no list of fonts', errors: [], status: 200 } };
  }
  const listed: FontInfo[] = [];
  for (const entry of fonts) {
    if (isRecord(entry) && typeof entry['key'] === 'string' && typeof entry['bytes'] === 'number') listed.push({ key: entry['key'], bytes: entry['bytes'] });
  }
  return { ok: true, value: listed };
}

/** One font's bytes. A failure body is JSON like every other call; a success body is the raw font. */
export async function fetchFontBytes(key: string, options: ApiOptions = {}): Promise<ApiResult<Uint8Array>> {
  const baseUrl = options.baseUrl ?? DEFAULT_API_BASE;
  const fetchFn = options.fetchFn ?? fetch;
  let response: Response;
  try {
    response = await fetchFn(`${baseUrl}/fonts/${encodeURIComponent(key)}`, { signal: options.signal ?? null });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, failure: { code: 'aborted', message: 'the request was cancelled', errors: [], status: 0 } };
    }
    return {
      ok: false,
      failure: { code: 'preview_api_unreachable', message: `cannot reach the preview API at ${baseUrl || '/'} (${err instanceof Error ? err.message : String(err)}); ${UNREACHABLE_HINT}`, errors: [], status: 0 },
    };
  }
  if (!response.ok) {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      /* not JSON: failureFromBody reports the status */
    }
    return { ok: false, failure: failureFromBody(response.status, body) };
  }
  return { ok: true, value: new Uint8Array(await response.arrayBuffer()) };
}
