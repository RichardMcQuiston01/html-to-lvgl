import { validateIr } from '../../../src/ir-core.mjs';
import { validateOverrides } from '../../../src/overrides-core.mjs';
import { FONT_KEY, looksLikeLvglFont } from './fontFiles';
import type { FontData, IrDocument, SidecarOverrides } from './types';

/**
 * What the editor keeps in this browser between visits, so a reload or a closed tab does not lose work when there is
 * no preview API workspace to save to:
 *
 *  - the page being edited: its IR, its file name, the edits, and the saved state the edits are compared with;
 *  - the fonts opened with "Open fonts…".
 *
 * It lives in IndexedDB, on this device, and is never sent anywhere. Everything is behind {@link BrowserStore} so the
 * logic can be tested without a browser; every method returns a value and never throws, and a stored record is
 * validated when it is read back (it may be from an older version of the editor, or damaged).
 */

/** Bumped when the shape of a stored session changes, so an old record is dropped instead of misread. */
export const STORAGE_SCHEMA = 1;

export interface StoredSession {
  schema: number;
  /** The name shown in the toolbar (the opened file's name, or the example's). */
  fileName: string;
  ir: IrDocument;
  /** The edits as they are now. */
  sidecar: SidecarOverrides;
  /** The edits as last saved or downloaded: what "unsaved" is measured against. */
  savedSidecar: SidecarOverrides;
  /** When it was kept, as milliseconds since the epoch. */
  savedAt: number;
}

export type StoreResult = { ok: true } | { ok: false; message: string };
export type LoadResult<T> = { ok: true; value: T } | { ok: false; message: string };

export interface BrowserStore {
  /** The kept page, null when none is kept. A record that cannot be used is `{ ok: false }` with the reason. */
  loadSession(): Promise<LoadResult<StoredSession | null>>;
  saveSession(session: StoredSession): Promise<StoreResult>;
  clearSession(): Promise<StoreResult>;
  /** The kept fonts. A font that is damaged is left out. */
  loadFonts(): Promise<LoadResult<FontData[]>>;
  /** Replace the kept fonts with exactly these (an empty list forgets them all). */
  saveFonts(fonts: readonly FontData[]): Promise<StoreResult>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Check a record read from storage and return it as a session, or say why it cannot be used. */
export function validateStoredSession(raw: unknown): LoadResult<StoredSession> {
  if (!isRecord(raw)) return { ok: false, message: 'the kept work is not a record' };
  if (raw['schema'] !== STORAGE_SCHEMA) return { ok: false, message: `the kept work is from a different version of the editor (format ${String(raw['schema'])}, this one reads ${STORAGE_SCHEMA})` };
  if (typeof raw['fileName'] !== 'string' || raw['fileName'] === '') return { ok: false, message: 'the kept work has no file name' };
  if (typeof raw['savedAt'] !== 'number') return { ok: false, message: 'the kept work has no time' };
  const ir = validateIr(raw['ir']);
  if (!ir.ok) return { ok: false, message: `the kept page is not a valid IR: ${ir.errors.join('; ')}` };
  for (const field of ['sidecar', 'savedSidecar'] as const) {
    const checked = validateOverrides(raw[field]);
    if (!checked.ok) return { ok: false, message: `the kept ${field === 'sidecar' ? 'edits are' : 'saved edits are'} not a valid sidecar: ${checked.errors.join('; ')}` };
  }
  return {
    ok: true,
    value: {
      schema: STORAGE_SCHEMA,
      fileName: raw['fileName'],
      ir: raw['ir'] as IrDocument,
      sidecar: raw['sidecar'] as SidecarOverrides,
      savedSidecar: raw['savedSidecar'] as SidecarOverrides,
      savedAt: raw['savedAt'],
    },
  };
}

/** The fonts in a stored list that are still usable: a valid key and bytes that still look like an LVGL font. */
export function usableStoredFonts(raw: unknown): FontData[] {
  if (!Array.isArray(raw)) return [];
  const fonts: FontData[] = [];
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry['key'] !== 'string' || !FONT_KEY.test(entry['key'])) continue;
    const data: unknown = entry['data'];
    const bytes: Uint8Array | null = data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : null;
    if (bytes !== null && looksLikeLvglFont(bytes)) fonts.push({ key: entry['key'], data: bytes });
  }
  return fonts;
}

/** A copy that shares nothing with the original, as a real database gives back (and a test store must too). */
const copy = <T>(value: T): T => structuredClone(value);

/** A store that keeps everything in memory: for tests, and for a browser that has no usable IndexedDB. */
export function createMemoryStore(): BrowserStore {
  let session: StoredSession | null = null;
  let fonts: FontData[] = [];
  return {
    loadSession: () => {
      if (session === null) return Promise.resolve({ ok: true, value: null });
      const checked = validateStoredSession(copy(session));
      return Promise.resolve(checked);
    },
    saveSession: (next) => {
      session = copy(next);
      return Promise.resolve({ ok: true });
    },
    clearSession: () => {
      session = null;
      return Promise.resolve({ ok: true });
    },
    loadFonts: () => Promise.resolve({ ok: true, value: usableStoredFonts(copy(fonts)) }),
    saveFonts: (next) => {
      fonts = copy([...next]);
      return Promise.resolve({ ok: true });
    },
  };
}

const DATABASE_NAME = 'html2lvgl-editor';
const DATABASE_VERSION = 1;
const SESSION_STORE = 'session';
const SESSION_KEY = 'current';
const FONT_STORE = 'fonts';

/** What went wrong, in words a person can act on. A full disk or quota is the one a person can do something about. */
function describeError(error: unknown): string {
  const name: string = error instanceof DOMException || error instanceof Error ? error.name : '';
  const detail: string = error instanceof Error ? error.message : String(error);
  if (name === 'QuotaExceededError') return 'the browser has no more room for this site (free some space, or download the sidecar instead)';
  return detail === '' ? 'the browser refused' : detail;
}

/** Run a transaction to completion. Resolves when the data is committed, not merely requested. */
function runTransaction<T>(database: IDBDatabase, stores: string[], mode: IDBTransactionMode, work: (transaction: IDBTransaction) => IDBRequest | undefined): Promise<LoadResult<T | undefined>> {
  return new Promise((resolve) => {
    let request: IDBRequest | undefined;
    try {
      const transaction = database.transaction(stores, mode);
      transaction.oncomplete = () => resolve({ ok: true, value: request === undefined ? undefined : (request.result as T) });
      transaction.onerror = () => resolve({ ok: false, message: describeError(transaction.error) });
      transaction.onabort = () => resolve({ ok: false, message: describeError(transaction.error) });
      request = work(transaction);
    } catch (err) {
      resolve({ ok: false, message: describeError(err) });
    }
  });
}

const toStoreResult = (result: LoadResult<unknown>): StoreResult => (result.ok ? { ok: true } : { ok: false, message: result.message });

function createIndexedDbStore(database: IDBDatabase): BrowserStore {
  return {
    async loadSession() {
      const read = await runTransaction<unknown>(database, [SESSION_STORE], 'readonly', (transaction) => transaction.objectStore(SESSION_STORE).get(SESSION_KEY));
      if (!read.ok) return read;
      if (read.value === undefined) return { ok: true, value: null };
      return validateStoredSession(read.value);
    },
    async saveSession(session) {
      return toStoreResult(await runTransaction(database, [SESSION_STORE], 'readwrite', (transaction) => transaction.objectStore(SESSION_STORE).put(session, SESSION_KEY)));
    },
    async clearSession() {
      return toStoreResult(await runTransaction(database, [SESSION_STORE], 'readwrite', (transaction) => transaction.objectStore(SESSION_STORE).delete(SESSION_KEY)));
    },
    async loadFonts() {
      const read = await runTransaction<unknown>(database, [FONT_STORE], 'readonly', (transaction) => transaction.objectStore(FONT_STORE).getAll());
      if (!read.ok) return read;
      return { ok: true, value: usableStoredFonts(read.value) };
    },
    async saveFonts(fonts) {
      return toStoreResult(
        await runTransaction(database, [FONT_STORE], 'readwrite', (transaction) => {
          const store = transaction.objectStore(FONT_STORE);
          store.clear();
          let last: IDBRequest | undefined;
          for (const font of fonts) last = store.put({ key: font.key, data: font.data });
          return last;
        }),
      );
    },
  };
}

export interface OpenStoreOptions {
  /** Give up waiting for the browser after this long (default 2000 ms), so a blocked database never holds the editor up. */
  timeoutMs?: number;
  /** For tests; defaults to the browser's `indexedDB`. */
  factory?: IDBFactory | undefined;
}

/**
 * Open the browser's database. Resolves to null, never rejects, when there is none to use: no IndexedDB (an old or
 * locked-down browser), a private window that refuses it, a blocked upgrade, or no answer within the time limit.
 */
export function openBrowserStore(options: OpenStoreOptions = {}): Promise<BrowserStore | null> {
  const factory: IDBFactory | undefined = 'factory' in options ? options.factory : typeof indexedDB === 'undefined' ? undefined : indexedDB;
  if (factory === undefined) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), options.timeoutMs ?? 2000);
    const done = (store: BrowserStore | null): void => {
      clearTimeout(timer);
      resolve(store);
    };
    try {
      const request = factory.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(SESSION_STORE)) database.createObjectStore(SESSION_STORE);
        if (!database.objectStoreNames.contains(FONT_STORE)) database.createObjectStore(FONT_STORE, { keyPath: 'key' });
      };
      request.onsuccess = () => done(createIndexedDbStore(request.result));
      request.onerror = () => done(null);
      request.onblocked = () => done(null);
    } catch {
      done(null);
    }
  });
}
