import { describe, expect, it } from 'vitest';
import { EXAMPLE_FILE_NAME, EXAMPLE_IR } from '../src/example';
import { STORAGE_SCHEMA, createMemoryStore, openBrowserStore, usableStoredFonts, validateStoredSession, type StoredSession } from '../src/lib/browserStore';
import type { SidecarOverrides } from '../src/lib/types';

const edits: SidecarOverrides = { version: 1, nodes: { card: { attrs: { height: 90 } } } };
const none: SidecarOverrides = { version: 1, nodes: {} };

const session = (overrides: Partial<StoredSession> = {}): StoredSession => ({
  schema: STORAGE_SCHEMA,
  fileName: EXAMPLE_FILE_NAME,
  ir: EXAMPLE_IR,
  sidecar: structuredClone(edits), // a copy per session: a test that changes one must not change the fixture
  savedSidecar: structuredClone(none),
  savedAt: 1_700_000_000_000,
  ...overrides,
});

/** Bytes that start like an lv_font_conv binary font. */
const fontBytes = (...rest: number[]): Uint8Array => new Uint8Array([0x30, 0, 0, 0, 0x68, 0x65, 0x61, 0x64, ...rest]);

describe('validateStoredSession', () => {
  it('accepts a session and returns it', () => {
    const result = validateStoredSession(structuredClone(session()));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.fileName).toBe(EXAMPLE_FILE_NAME);
      expect(result.value.sidecar).toEqual(edits);
      expect(result.value.savedSidecar).toEqual(none);
    }
  });

  it('says what is wrong with a record that cannot be used', () => {
    const reason = (raw: unknown): string => {
      const result = validateStoredSession(raw);
      return result.ok ? 'accepted' : result.message;
    };
    expect(reason(null)).toContain('not a record');
    expect(reason([1])).toContain('not a record');
    expect(reason({ ...session(), schema: 99 })).toContain('different version of the editor');
    expect(reason({ ...session(), fileName: '' })).toContain('no file name');
    expect(reason({ ...session(), savedAt: 'yesterday' })).toContain('no time');
    expect(reason({ ...session(), ir: { nope: true } })).toContain('not a valid IR');
    expect(reason({ ...session(), sidecar: { version: 9, nodes: {} } })).toContain('kept edits are not a valid sidecar');
    expect(reason({ ...session(), savedSidecar: 'x' })).toContain('kept saved edits are not a valid sidecar');
  });
});

describe('the memory store', () => {
  it('keeps a session and gives back a copy that shares nothing with what was saved', async () => {
    const store = createMemoryStore();
    expect(await store.loadSession()).toEqual({ ok: true, value: null });
    const original = session();
    expect((await store.saveSession(original)).ok).toBe(true);
    const loaded = await store.loadSession();
    expect(loaded.ok && loaded.value).toEqual(original);
    if (loaded.ok && loaded.value !== null) loaded.value.sidecar.nodes['card'] = { remove: true }; // changing what was read...
    const again = await store.loadSession();
    expect(again.ok && again.value?.sidecar).toEqual(edits); // ...does not change what is kept
    original.sidecar.nodes['other'] = { remove: true }; // nor does changing what was saved
    const third = await store.loadSession();
    expect(third.ok && third.value?.sidecar).toEqual(edits);
  });

  it('forgets a session when asked', async () => {
    const store = createMemoryStore();
    await store.saveSession(session());
    expect((await store.clearSession()).ok).toBe(true);
    expect(await store.loadSession()).toEqual({ ok: true, value: null });
  });

  it('reports a kept session that has become unusable, with the reason, instead of returning it', async () => {
    const store = createMemoryStore();
    await store.saveSession(session({ ir: { nope: true } as never }));
    const loaded = await store.loadSession();
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) expect(loaded.message).toContain('not a valid IR');
  });

  it('keeps fonts byte for byte, replaces the whole set on each save, and forgets them all on an empty one', async () => {
    const store = createMemoryStore();
    await store.saveFonts([{ key: 'a_28', data: fontBytes(1, 2) }, { key: 'b_12', data: fontBytes(3) }]);
    const first = await store.loadFonts();
    expect(first.ok && first.value.map((font) => [font.key, Array.from(font.data)])).toEqual([['a_28', Array.from(fontBytes(1, 2))], ['b_12', Array.from(fontBytes(3))]]);
    await store.saveFonts([{ key: 'c_20', data: fontBytes(9) }]);
    const second = await store.loadFonts();
    expect(second.ok && second.value.map((font) => font.key)).toEqual(['c_20']);
    await store.saveFonts([]);
    expect(await store.loadFonts()).toEqual({ ok: true, value: [] });
  });
});

describe('usableStoredFonts', () => {
  it('leaves out a font whose key or bytes are no good, and accepts bytes as an ArrayBuffer', () => {
    const fonts = usableStoredFonts([
      { key: 'good_28', data: fontBytes(1) },
      { key: 'from_buffer_12', data: fontBytes(2).buffer },
      { key: 'bad name', data: fontBytes(3) },
      { key: 'junk_1', data: new TextEncoder().encode('not a font at all') },
      { key: 'no_data_1' },
      null,
      'text',
    ]);
    expect(fonts.map((font) => font.key)).toEqual(['good_28', 'from_buffer_12']);
    expect(usableStoredFonts('not a list')).toEqual([]);
  });
});

describe('openBrowserStore never throws and never hangs', () => {
  it('is null where there is no IndexedDB', async () => {
    expect(await openBrowserStore()).toBeNull(); // this test runs in Node
    expect(await openBrowserStore({ factory: undefined })).toBeNull();
  });

  /** An IDBFactory whose `open` behaves as the test says; only the parts openBrowserStore touches. */
  const factoryThat = (behave: (request: Record<string, unknown>) => void): IDBFactory =>
    ({
      open: () => {
        const request: Record<string, unknown> = {};
        queueMicrotask(() => behave(request));
        return request;
      },
    }) as unknown as IDBFactory;

  it('is null when the browser refuses to open it (a private window)', async () => {
    const refused = factoryThat((request) => (request['onerror'] as () => void)());
    expect(await openBrowserStore({ factory: refused })).toBeNull();
  });

  it('is null when opening is blocked', async () => {
    const blocked = factoryThat((request) => (request['onblocked'] as () => void)());
    expect(await openBrowserStore({ factory: blocked })).toBeNull();
  });

  it('is null when open itself throws', async () => {
    const throwing = { open: () => { throw new DOMException('denied', 'SecurityError'); } } as unknown as IDBFactory;
    expect(await openBrowserStore({ factory: throwing })).toBeNull();
  });

  it('is null when the browser never answers, after the time limit', async () => {
    const silent = factoryThat(() => undefined);
    const started = Date.now();
    expect(await openBrowserStore({ factory: silent, timeoutMs: 30 })).toBeNull();
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
