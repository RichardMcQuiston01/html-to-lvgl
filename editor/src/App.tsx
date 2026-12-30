import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AddWidgetBar } from './components/AddWidgetBar';
import { ComponentBar } from './components/ComponentBar';
import { CanvasView, type CanvasEditing } from './components/CanvasView';
import { DiagnosticsPanel, type LabelledFailure } from './components/DiagnosticsPanel';
import { PropertiesPanel } from './components/PropertiesPanel';
import { StorageNotice, type StorageNoticeState } from './components/StorageNotice';
import { Toolbar, type ApiState, type SaveState } from './components/Toolbar';
import { TreePanel } from './components/TreePanel';
import { EXAMPLE_FILE_NAME, EXAMPLE_IR } from './example';
import { checkHealth, fetchFontBytes, fetchFonts, fetchSidecar, saveSidecar } from './lib/api';
import { builderFor, rootTagOf, componentOperations, type Props } from '../../src/component-builders.mjs';
import { isFlex, layoutInfo, planDrag } from './lib/geometry';
import { editedIr, editedIrFileName } from './lib/irExport';
import { canRedo, canUndo, createHistory, pushHistory, redoHistory, undoHistory, type History } from './lib/history';
import { designSize, parseIrText } from './lib/irFile';
import { chooseRenderer, createApiRenderer, readEnginePreference, type Renderer } from './lib/renderer';
import { fontSignature, loadWasmRenderer } from './lib/wasmRenderer';
import { STORAGE_SCHEMA, openBrowserStore, type BrowserStore } from './lib/browserStore';
import { downloadText } from './lib/download';
import { fontsUsed, mergeFonts, missingFonts, readFontFiles } from './lib/fontFiles';
import { parseSidecarText, sidecarFileName, sidecarToText } from './lib/sidecarFile';
import { ancestorIds, flattenTree, idsByName, ROOT_ID, visibleRows, type TreeRow } from './lib/irTree';
import {
  addedNames, addOperations, allNames, effectiveView, insertionPoint, movedNames, planDrop, planStep, positionOf, withAddedWidgets, withOperation, withoutAddedWidget,
  type DropZone, type MovePlan, type Step, type WidgetKind,
} from './lib/structure';
import {
  countDifferences, countEdits, emptySidecar, isRemoved, knownAttrKeys, nodeWithSidecar, removedRowIds, sidecarsEqual, withAttr, withoutAttr, withRemoved,
  type AttrValue,
} from './lib/sidecar';
import type { ApiFailure, FontData, IrDocument, RenderResponse, SidecarOverrides, Size } from './lib/types';

/** Used when an IR's root view has no pixel size. */
const DEFAULT_SIZE: Size = { width: 320, height: 240 };

/**
 * Build the editor with `VITE_PREVIEW_API=off` for a static site that has no preview API behind it: the editor then
 * never asks for one, and previews in the browser only.
 */
const PREVIEW_API_OFF: boolean = import.meta.env['VITE_PREVIEW_API'] === 'off';

/** How long after the last change the work is kept in the browser, so typing a value is one write. */
const KEEP_DELAY_MS = 500;

/** Restoring waits for the preview API's answer about a workspace; it never holds the editor up longer than this. */
const RESTORE_LIMIT_MS = 4000;

/** Is there a preview API? Decided once, at start; a preview API started later needs a reload. */
type ApiProbe = 'checking' | 'present' | 'absent';

/** Wait this long after the last edit before rendering, so typing a value is one render. */
const RENDER_DELAY_MS = 120;

type RenderState =
  | { status: 'idle' }
  | { status: 'loading'; previous: RenderResponse | null }
  | { status: 'ready'; response: RenderResponse }
  | { status: 'error'; failure: ApiFailure };

/** Can edits be saved? `unknown` until the preview API has answered. */
type WorkspaceState = 'unknown' | 'on' | 'off';

/** Typing in a text field must keep the browser's own undo, so the app's shortcuts leave those events alone. */
const isTypingTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export function App() {
  const [ir, setIr] = useState<IrDocument>(EXAMPLE_IR);
  const [fileName, setFileName] = useState<string>(EXAMPLE_FILE_NAME);
  /** Counts every open, so opening the same page again (the example) still reloads its saved sidecar. */
  const [openCount, setOpenCount] = useState<number>(0);
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [render, setRender] = useState<RenderState>({ status: 'idle' });
  const [apiState, setApiState] = useState<ApiState>(PREVIEW_API_OFF ? 'offline' : 'checking');
  const [apiProbe, setApiProbe] = useState<ApiProbe>(PREVIEW_API_OFF ? 'absent' : 'checking');
  /** Who draws the picture: LVGL in WebAssembly in this page, or the preview API's render program. Null until chosen. */
  const [renderer, setRenderer] = useState<Renderer | null>(null);
  const [rendererNote, setRendererNote] = useState<string | null>(null);
  /** False when WebAssembly was asked for with `?engine=wasm` and could not be loaded. */
  const [rendererUsable, setRendererUsable] = useState<boolean>(true);
  /** Counts every change to the converted fonts the renderer was given, so the picture is redrawn with them. */
  const [fontsVersion, setFontsVersion] = useState<number>(0);
  const [fontsFailure, setFontsFailure] = useState<ApiFailure | null>(null);
  /** What the renderer was last given, so an unchanged set of fonts does not cause another render. */
  const givenFonts = useRef<string>('');
  /** The converted fonts the preview API holds, and the ones opened in this page (the latter win a name both have). */
  const [apiFonts, setApiFonts] = useState<FontData[]>([]);
  const [localFonts, setLocalFonts] = useState<FontData[]>([]);
  /** Font files that were chosen and could not be used, with why. */
  const [fontFilesFailure, setFontFilesFailure] = useState<ApiFailure | null>(null);
  /** The sidecar was just downloaded (no workspace to save it in); true until the next edit. */
  const [downloaded, setDownloaded] = useState<boolean>(false);
  /** The browser's database, once opened; null when there is none to use (lib/browserStore.ts). */
  const [store, setStore] = useState<BrowserStore | null>(null);
  const [storeOpened, setStoreOpened] = useState<boolean>(false);
  /** The kept page and fonts are put back before anything is drawn, so the first picture is of the right page. */
  const [restoreState, setRestoreState] = useState<'pending' | 'done'>('pending');
  const [fontsRestored, setFontsRestored] = useState<boolean>(false);
  const [storageNotice, setStorageNotice] = useState<StorageNoticeState | null>(null);
  /** The selected widget. A named widget is followed by name, so it stays selected when a move changes its place in the tree. */
  const [selection, setSelection] = useState<{ id: string; name: string | null } | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [zoom, setZoom] = useState<number>(2);

  const [history, setHistory] = useState<History<SidecarOverrides>>(() => createHistory(emptySidecar()));
  const [savedSidecar, setSavedSidecar] = useState<SidecarOverrides>(() => emptySidecar());
  const [workspace, setWorkspace] = useState<WorkspaceState>('unknown');
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [loadFailure, setLoadFailure] = useState<ApiFailure | null>(null);
  const [saveFailure, setSaveFailure] = useState<ApiFailure | null>(null);
  /** Why a drag or a nudge did nothing; cleared when the selection changes or something works. */
  const [hint, setHint] = useState<string | null>(null);

  const sidecar = history.present;
  const dirty = !sidecarsEqual(sidecar, savedSidecar);

  // The tree as the converter will build it: the page with the sidecar's adds and moves applied.
  const structure = useMemo(() => effectiveView(ir.view, sidecar), [ir, sidecar]);
  const viewTree = structure.view;
  const rows = useMemo(() => flattenTree(viewTree), [viewTree]);
  const idForName = useMemo(() => idsByName(rows), [rows]);
  const shownRows = useMemo(() => visibleRows(rows, collapsed), [rows, collapsed]);
  const knownKeys = useMemo(() => knownAttrKeys(viewTree), [viewTree]);
  const removedIds = useMemo(() => removedRowIds(rows, sidecar), [rows, sidecar]);
  const editedNames = useMemo(() => new Set(Object.keys(sidecar.nodes)), [sidecar]);
  const addedSet = useMemo(() => addedNames(sidecar), [sidecar]);
  const movedSet = useMemo(() => movedNames(sidecar), [sidecar]);
  const selectedRow = useMemo(() => {
    if (selection === null) return null;
    return (selection.name !== null ? rows.find((row) => row.name === selection.name) : rows.find((row) => row.id === selection.id)) ?? null;
  }, [selection, rows]);
  const selectedId = selectedRow?.id ?? null;
  const selectedName = selectedRow?.name ?? null;

  // Choose the renderer once: WebAssembly when its files are served, else the preview API (`?engine=api|wasm` forces one).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const choice = await chooseRenderer(readEnginePreference(window.location.search), () => loadWasmRenderer(), createApiRenderer());
      if (cancelled) return;
      setRenderer(choice.renderer);
      setRendererNote(choice.note);
      setRendererUsable(choice.usable);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- Keeping work in this browser (lib/browserStore.ts) --------------------------------------------------------
  // Open the browser's database once. With none to use, everything below simply does nothing and the person is told.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const opened = await openBrowserStore();
      if (cancelled) return;
      setStore(opened);
      setStoreOpened(true);
      if (opened === null) setStorageNotice({ kind: 'unavailable' });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Put the opened fonts back. They do not depend on a workspace, so this does not wait for the preview API.
  useEffect(() => {
    if (!storeOpened) return undefined;
    if (store === null) {
      setFontsRestored(true);
      return undefined;
    }
    let cancelled = false;
    void (async () => {
      const kept = await store.loadFonts();
      if (cancelled) return;
      if (kept.ok) {
        if (kept.value.length > 0) setLocalFonts((current) => mergeFonts(kept.value, current));
      } else {
        setStorageNotice({ kind: 'discarded', message: `Fonts kept in this browser could not be read (${kept.message}).` });
      }
      setFontsRestored(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [storeOpened, store]);

  // Put the page and its edits back, but only where there is no workspace: with one, the sidecar file is the truth and
  // the preview API's answer replaces what is here. So this waits until it is known whether there is a workspace.
  useEffect(() => {
    if (!storeOpened || restoreState !== 'pending' || workspace === 'unknown') return undefined;
    if (store === null || workspace === 'on') {
      setRestoreState('done');
      return undefined;
    }
    let cancelled = false;
    void (async () => {
      const kept = await store.loadSession();
      if (cancelled) return;
      if (!kept.ok) {
        setStorageNotice({ kind: 'discarded', message: `Work kept in this browser could not be restored (${kept.message}), so it was thrown away.` });
        void store.clearSession();
      } else if (kept.value !== null) {
        setIr(kept.value.ir);
        setFileName(kept.value.fileName);
        setOpenCount((count) => count + 1);
        setHistory(createHistory(kept.value.sidecar));
        setSavedSidecar(kept.value.savedSidecar);
        setStorageNotice({ kind: 'restored', fileName: kept.value.fileName, edits: countEdits(kept.value.sidecar) });
      }
      setRestoreState('done');
    })();
    return () => {
      cancelled = true;
    };
  }, [storeOpened, store, restoreState, workspace]);

  // Never wait for a preview API that does not give a clear answer: draw after a while whatever happened.
  useEffect(() => {
    const timer = setTimeout(() => setRestoreState('done'), RESTORE_LIMIT_MS);
    return () => clearTimeout(timer);
  }, []);

  // Keep the page and its edits, a moment after the last change. Nothing worth keeping (the example, untouched) forgets it.
  const keepWork = store !== null && workspace === 'off' && restoreState === 'done';
  const keepSession = useCallback(async (): Promise<void> => {
    if (store === null) return;
    const nothingToKeep = fileName === EXAMPLE_FILE_NAME && countEdits(sidecar) === 0 && countEdits(savedSidecar) === 0;
    const result = nothingToKeep ? await store.clearSession() : await store.saveSession({ schema: STORAGE_SCHEMA, fileName, ir, sidecar, savedSidecar, savedAt: Date.now() });
    setStorageNotice((current) =>
      result.ok ? (current?.kind === 'problem' ? null : current) : { kind: 'problem', message: `Your work could not be kept in this browser: ${result.message}` },
    );
  }, [store, ir, fileName, sidecar, savedSidecar]);
  useEffect(() => {
    if (!keepWork) return undefined;
    const timer = setTimeout(() => void keepSession(), KEEP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [keepWork, keepSession]);

  // A tab that is closing or going away gets what is pending written now, without the wait.
  const keepNow = useRef<() => Promise<void>>(() => Promise.resolve());
  keepNow.current = keepWork ? keepSession : () => Promise.resolve();
  useEffect(() => {
    const flush = (): void => void keepNow.current();
    const flushWhenHidden = (): void => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flushWhenHidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', flushWhenHidden);
    };
  }, []);

  // Keep the opened fonts, after the kept ones were put back (so an empty list does not wipe them first).
  useEffect(() => {
    if (store === null || !fontsRestored) return;
    void store.saveFonts(localFonts).then((result) => {
      if (!result.ok) setStorageNotice({ kind: 'problem', message: `Your fonts could not be kept in this browser: ${result.message}` });
    });
  }, [store, fontsRestored, localFonts]);

  // The fonts the renderer is given. Given before the render effect below runs, in the same pass, so a render
  // always sees them; redrawn only when a font was added, changed or removed (compared by content, not size).
  const fonts = useMemo(() => mergeFonts(apiFonts, localFonts), [apiFonts, localFonts]);
  /** Nothing is drawn until what was kept has been put back. */
  const restoring = restoreState === 'pending' || !fontsRestored;
  useEffect(() => {
    if (renderer === null || renderer.setFonts === undefined) return;
    renderer.setFonts(fonts);
    const signature = fonts.map((font) => `${font.key}=${fontSignature(font.data)}`).join('|');
    if (signature !== givenFonts.current) {
      givenFonts.current = signature;
      setFontsVersion((version) => version + 1);
    }
  }, [renderer, fonts]);

  // Fonts the page names that nothing has loaded: LVGL draws those in its default font, so say which to open.
  const missing = useMemo(
    () => (renderer?.engine === 'wasm' && rendererUsable ? missingFonts(fontsUsed(viewTree, sidecar), fonts.map((font) => font.key)) : []),
    [renderer, rendererUsable, viewTree, sidecar, fonts],
  );

  // Render whenever the IR or the edits change. A newer request cancels the one in flight.
  useEffect(() => {
    if (renderer === null || restoring) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setRender((current) => ({
        status: 'loading',
        previous: current.status === 'ready' ? current.response : current.status === 'loading' ? current.previous : null,
      }));
      void (async () => {
        const result = await renderer.render(ir, designSize(ir, DEFAULT_SIZE), { signal: controller.signal, sidecar });
        if (controller.signal.aborted) return;
        // Only the API renderer says anything about the API; the health check below covers saving.
        if (renderer.engine === 'api') setApiState(result.ok || result.failure.code !== 'preview_api_unreachable' ? 'online' : 'offline');
        setRender(result.ok ? { status: 'ready', response: result.value } : { status: 'error', failure: result.failure });
      })();
    }, RENDER_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [ir, sidecar, renderer, fontsVersion, restoring]);

  // The converted fonts a page may use come from the preview API's --fonts directory. A renderer that runs in
  // the page has to be given them; the API's own render program reads that directory itself. Read again when a
  // page is opened, so a font converted since shows up.
  useEffect(() => {
    if (renderer === null || renderer.setFonts === undefined || apiProbe !== 'present') return undefined;
    const controller = new AbortController();
    void (async () => {
      const listed = await fetchFonts({ signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!listed.ok) {
        // An API that is down is already shown by its badge; anything else about the fonts is shown here.
        setFontsFailure(listed.failure.code === 'preview_api_unreachable' || listed.failure.code === 'aborted' ? null : listed.failure);
        return;
      }
      const loaded: FontData[] = [];
      for (const info of listed.value) {
        const bytes = await fetchFontBytes(info.key, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!bytes.ok) {
          setFontsFailure(bytes.failure);
          return;
        }
        loaded.push({ key: info.key, data: bytes.value });
      }
      setFontsFailure(null);
      setApiFonts(loaded);
    })();
    return () => controller.abort();
  }, [renderer, ir, openCount, apiProbe]);

  // Is the preview API there at all? (A render failure above also updates this.)
  useEffect(() => {
    if (PREVIEW_API_OFF) return undefined;
    const controller = new AbortController();
    void (async () => {
      const result = await checkHealth({ signal: controller.signal });
      if (controller.signal.aborted) return;
      setApiState(result.ok ? 'online' : 'offline');
      setApiProbe(result.ok ? 'present' : 'absent');
    })();
    return () => controller.abort();
  }, []);

  // Load the page's saved sidecar when a page is opened. With no preview API there is nowhere to save, which is
  // not an error (a static site): Save says why, and nothing is requested.
  useEffect(() => {
    if (apiProbe === 'checking') return undefined;
    if (apiProbe === 'absent') {
      setWorkspace('off');
      return undefined;
    }
    const controller = new AbortController();
    void (async () => {
      const result = await fetchSidecar(ir.name, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (result.ok) {
        const loaded = result.value.sidecar ?? emptySidecar();
        setWorkspace('on');
        setLoadFailure(null);
        setHistory(createHistory(loaded));
        setSavedSidecar(loaded);
      } else if (result.failure.code === 'workspace_not_configured') {
        setWorkspace('off');
      } else if (result.failure.code !== 'aborted') {
        // Unreachable, or a saved file the API refuses (corrupt): say so, and start from no edits.
        setLoadFailure(result.failure);
      }
    })();
    return () => controller.abort();
  }, [ir, openCount, apiProbe]);

  // Closing the tab with unsaved edits asks first, unless this browser is keeping them (they are there next visit).
  useEffect(() => {
    if (!dirty || keepWork) return undefined;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, keepWork]);

  const edit = useCallback((change: (current: SidecarOverrides) => SidecarOverrides) => {
    setHistory((current) => pushHistory(current, change(current.present), sidecarsEqual));
    setSaving('idle');
  }, []);

  const baseValue = useCallback(
    (nodeName: string, key: string): AttrValue | undefined => {
      const id = idForName.get(nodeName);
      return rows.find((row) => row.id === id)?.node.attrs[key];
    },
    [idForName, rows],
  );

  const onSetAttr = useCallback(
    (nodeName: string, key: string, value: AttrValue) => {
      // Setting an attribute back to the page's own value is no override at all.
      const same = value !== null && Object.is(baseValue(nodeName, key), value);
      edit((current) => (same ? withoutAttr(current, nodeName, key) : withAttr(current, nodeName, key, value)));
    },
    [baseValue, edit],
  );
  /** Several attributes of one widget as a single undo step (a drag changes x and y together). */
  const onSetAttrs = useCallback(
    (nodeName: string, changes: Record<string, number>) => {
      edit((current) =>
        Object.entries(changes).reduce(
          (next, [key, value]) => (Object.is(baseValue(nodeName, key), value) ? withoutAttr(next, nodeName, key) : withAttr(next, nodeName, key, value)),
          current,
        ),
      );
    },
    [baseValue, edit],
  );
  /** Carry out an allowed move (a drag in the tree or a move button). */
  const moveTo = useCallback(
    (name: string, plan: Extract<MovePlan, { ok: true }>) => {
      if (plan.unchanged) return;
      setHint(null);
      edit((current) => withOperation(current, { op: 'move', name, parent: plan.parent, index: plan.index }));
    },
    [edit],
  );

  /** The four move buttons for the selected widget: what each would do, or why it cannot. */
  const steps = useMemo<Record<Step, MovePlan> | null>(() => {
    if (selectedRow === null || selectedName === null || removedIds.has(selectedRow.id)) return null;
    if (selectedRow.id === ROOT_ID) return null;
    return { up: planStep(viewTree, selectedName, 'up'), down: planStep(viewTree, selectedName, 'down'), out: planStep(viewTree, selectedName, 'out'), in: planStep(viewTree, selectedName, 'in') };
  }, [selectedRow, selectedName, removedIds, viewTree]);

  const onStep = useCallback(
    (step: Step) => {
      const plan = steps?.[step];
      if (selectedName === null || plan === undefined) return;
      if (plan.ok) moveTo(selectedName, plan);
      else setHint(plan.reason);
    },
    [steps, selectedName, moveTo],
  );

  /** What dropping a dragged widget on a tree row would do. A row without a name cannot be addressed by a saved move. */
  const planDropOnRow = useCallback(
    (dragName: string, target: TreeRow, zone: DropZone): MovePlan => {
      if (target.id === ROOT_ID) return planDrop(viewTree, dragName, null, 'into');
      if (target.name === null) return { ok: false, reason: 'that widget has no name, so a move next to or into it cannot be saved (give it a data-lv-name)' };
      return planDrop(viewTree, dragName, target.name, zone);
    },
    [viewTree],
  );

  /** Where a new widget would go, in words: it follows the selection. Null when nowhere is possible. */
  const placement = useMemo<string | null>(() => {
    const point = insertionPoint(viewTree, selectedName);
    if (point === null) return null;
    if (selectedName !== null && point.parent === selectedName) return `inside ${selectedName}`;
    if (selectedName !== null) return `after ${selectedName}`;
    return 'at the end of the page';
  }, [viewTree, selectedName]);

  const addWidget = useCallback(
    (kind: WidgetKind) => {
      const point = insertionPoint(viewTree, selectedName, kind.tag);
      if (point === null) {
        setHint('There is nowhere to add a widget here: its parent has no name.');
        return;
      }
      const operations = addOperations(kind, point.parent, point.index, allNames(viewTree), isFlex(point.parentNode));
      setHint(null);
      edit((current) => withAddedWidgets(current, operations));
      setSelection({ id: '', name: operations[0]!.name }); // follow the new widget by name once the tree has it
    },
    [viewTree, selectedName, edit],
  );

  /** Add a component (several widgets) where a widget would go. Returns why it could not be added, or null. */
  const addComponent = useCallback(
    (componentName: string, props: Props): string | null => {
      const builder = builderFor(componentName);
      if (builder === null) return `There is no builder for ${componentName}.`;
      const point = insertionPoint(viewTree, selectedName, rootTagOf(builder));
      if (point === null) return 'There is nowhere to add a component here: its parent has no name.';
      const operations = componentOperations(builder, props, point.parent, point.index, allNames(viewTree), isFlex(point.parentNode));
      setHint(null);
      edit((current) => withAddedWidgets(current, operations));
      setSelection({ id: '', name: operations[0]!.name });
      return null;
    },
    [viewTree, selectedName, edit],
  );

  const onResetAttr = useCallback((nodeName: string, key: string) => edit((current) => withoutAttr(current, nodeName, key)), [edit]);
  /** Remove a widget: one added in the editor is taken back; an original one is marked removed in the sidecar. */
  const onRemoveNode = useCallback(
    (nodeName: string) => {
      if (addedSet.has(nodeName)) {
        const holder = positionOf(viewTree, nodeName)?.parentName;
        edit((current) => withoutAddedWidget(current, nodeName));
        setSelection(typeof holder === 'string' ? { id: '', name: holder } : null);
        return;
      }
      edit((current) => withRemoved(current, nodeName, true));
    },
    [addedSet, viewTree, edit],
  );
  const onRestoreNode = useCallback((nodeName: string) => edit((current) => withRemoved(current, nodeName, false)), [edit]);

  const undo = useCallback(() => {
    setHistory((current) => undoHistory(current));
    setSaving('idle');
  }, []);
  const redo = useCallback(() => {
    setHistory((current) => redoHistory(current));
    setSaving('idle');
  }, []);
  const revert = useCallback(() => edit(() => savedSidecar), [edit, savedSidecar]);

  /** Open a sidecar file: its edits replace the current ones, as one step that Undo takes back. */
  const onOpenSidecar = useCallback(async (file: File) => {
    const parsed = parseSidecarText(await file.text(), file.name);
    if (!parsed.ok) {
      setLoadFailure({ code: 'invalid_sidecar', message: parsed.message, errors: parsed.errors, status: 0 });
      return;
    }
    setLoadFailure(null);
    setHistory((current) => pushHistory(current, parsed.sidecar, sidecarsEqual));
    setSavedSidecar(parsed.sidecar);
    setDownloaded(false);
  }, []);

  /** Open converted fonts (`<key>.bin`). Files that cannot be fonts are listed with why and the rest are used. */
  const onOpenFonts = useCallback(async (files: File[]) => {
    const result = await readFontFiles(files);
    setLocalFonts((current) => mergeFonts(current, result.fonts));
    setFontFilesFailure(
      result.skipped.length === 0
        ? null
        : {
            code: 'font_files_skipped',
            message: `${result.skipped.length} font file${result.skipped.length === 1 ? ' was' : 's were'} not loaded`,
            errors: result.skipped.map((item) => `${item.name}: ${item.reason}`),
            status: 0,
          },
    );
  }, []);

  const onClearFonts = useCallback(() => {
    setLocalFonts([]);
    setFontFilesFailure(null);
  }, []);

  // With no workspace there is no file to save to, so the edits go to the person as a download (Ctrl+S does it too).
  const downloadSidecar = useCallback(() => {
    downloadText(sidecarFileName(ir.name), sidecarToText(sidecar));
    setSavedSidecar(sidecar);
    setDownloaded(true);
  }, [ir.name, sidecar]);

  // The page with the edits applied, as an IR file that needs no sidecar. The page's own files are not touched.
  const exportIr = useCallback(() => {
    const result = editedIr(ir, sidecar);
    if (!result.ok) {
      setHint(`Could not export the IR: ${result.message}${result.errors.length > 0 ? ` (${result.errors.join('; ')})` : ''}`);
      return;
    }
    downloadText(editedIrFileName(ir.name), result.text);
    setHint(
      result.skipped.length > 0
        ? `Exported the IR, but ${result.skipped.length} edit${result.skipped.length === 1 ? '' : 's'} could not be applied and ${result.skipped.length === 1 ? 'was' : 'were'} left out: ${result.skipped.join(' ')}`
        : `Exported ${editedIrFileName(ir.name)} with ${result.edits === 0 ? 'no edits' : `${result.edits} edit${result.edits === 1 ? '' : 's'} applied`}.`,
    );
  }, [ir, sidecar]);

  const save = useCallback(async () => {
    if (workspace === 'off') {
      if (countEdits(sidecar) > 0) downloadSidecar();
      return;
    }
    if (!dirty) return;
    setSaving('saving');
    setSaveFailure(null);
    const toSave = sidecar;
    const result = await saveSidecar(ir.name, toSave);
    if (result.ok) {
      setSavedSidecar(toSave);
      setWorkspace('on');
      setSaving('saved');
      return;
    }
    setSaving('idle');
    if (result.failure.code === 'workspace_not_configured') setWorkspace('off');
    else setSaveFailure(result.failure);
  }, [workspace, dirty, sidecar, ir.name, downloadSidecar]);

  const response = render.status === 'ready' ? render.response : render.status === 'loading' ? render.previous : null;
  const selectedBox = response?.boxes?.find((box) => box.name === selectedName) ?? null;

  // What the canvas may do with the selected widget: its layout (from its own and its parent's attributes, with the sidecar applied) decides.
  const editing = useMemo<CanvasEditing | null>(() => {
    if (selectedRow === null || selectedName === null || selectedBox === null || removedIds.has(selectedRow.id)) return null;
    const parentId = selectedRow.id.includes('.') ? selectedRow.id.slice(0, selectedRow.id.lastIndexOf('.')) : null;
    const parentRow = parentId === null ? null : (rows.find((row) => row.id === parentId) ?? null);
    const node = nodeWithSidecar(selectedRow.node, sidecar);
    const parent = parentRow === null ? null : nodeWithSidecar(parentRow.node, sidecar);
    const box = { x: selectedBox.x, y: selectedBox.y, width: selectedBox.width, height: selectedBox.height };
    return {
      layout: layoutInfo(parent, node),
      plan: (kind, dx, dy) => planDrag(node, parent, box, kind, dx, dy),
      onCommit: (changes) => {
        setHint(null);
        onSetAttrs(selectedName, changes);
      },
      onHint: setHint,
    };
  }, [selectedRow, selectedName, selectedBox, removedIds, rows, sidecar, onSetAttrs]);

  // Keyboard: undo, redo and save, except while typing in a field.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!event.ctrlKey && !event.metaKey && !isTypingTarget(event.target)) {
        // Delete takes the selected widget out (undo brings it back); Alt+Up and Alt+Down move it in the tree.
        if ((event.key === 'Delete' || event.key === 'Backspace') && selectedName !== null && selectedRow !== null && selectedRow.id !== ROOT_ID && !removedIds.has(selectedRow.id)) {
          event.preventDefault();
          onRemoveNode(selectedName);
          return;
        }
        if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
          event.preventDefault();
          onStep(event.key === 'ArrowUp' ? 'up' : 'down');
          return;
        }
      }
      // Arrow keys nudge the selected widget by 1 pixel, 10 with Shift. A drag has no keyboard equivalent without this.
      const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (arrow !== undefined && !event.ctrlKey && !event.metaKey && !event.altKey && editing !== null && !isTypingTarget(event.target)) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const plan = editing.plan({ type: 'move' }, arrow[0]! * step, arrow[1]! * step);
        if (plan.ok) editing.onCommit(plan.changes);
        else setHint(plan.reason);
        return;
      }
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        void save();
        return;
      }
      if (isTypingTarget(event.target)) return;
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [save, undo, redo, editing, selectedName, selectedRow, removedIds, onRemoveNode, onStep]);

  const openIr = useCallback(
    (next: IrDocument, name: string, force: boolean = false) => {
      const unsaved = countDifferences(sidecar, savedSidecar);
      if (!force && dirty && !window.confirm(`Discard ${unsaved} unsaved edit${unsaved === 1 ? '' : 's'} to ${fileName}?`)) return;
      setStorageNotice((current) => (current?.kind === 'restored' ? null : current)); // it is about the page that is being replaced
      setIr(next);
      setOpenCount((count) => count + 1);
      setFileName(name);
      setParseErrors([]);
      setSelection(null);
      setCollapsed(new Set());
      setHistory(createHistory(emptySidecar()));
      setSavedSidecar(emptySidecar());
      setSaving('idle');
      setDownloaded(false);
      setLoadFailure(null);
      setSaveFailure(null);
    },
    [dirty, sidecar, savedSidecar, fileName],
  );

  /** Forget the restored page and its edits and open the example (the person asked; no second question). */
  const startFresh = useCallback(() => openIr(EXAMPLE_IR, EXAMPLE_FILE_NAME, true), [openIr]);

  const onOpenFile = useCallback(
    async (file: File) => {
      const result = parseIrText(await file.text());
      if (result.ok) openIr(result.ir, file.name);
      else setParseErrors(result.errors.map((message) => `${file.name}: ${message}`));
    },
    [openIr],
  );

  const select = useCallback(
    (id: string | null) => {
      setHint(null);
      if (id === null) {
        setSelection(null);
        return;
      }
      const row = rows.find((candidate) => candidate.id === id) ?? null;
      setSelection({ id, name: row?.name ?? null });
      // Show the selection: open any collapsed ancestor.
      const ancestorKeys = ancestorIds(id).flatMap((ancestor) => rows.find((candidate) => candidate.id === ancestor)?.key ?? []);
      setCollapsed((current) => (ancestorKeys.some((key) => current.has(key)) ? new Set([...current].filter((key) => !ancestorKeys.includes(key))) : current));
    },
    [rows],
  );

  const toggle = useCallback((key: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);

  // Skipped structure operations, found here as soon as the sidecar changes and again by the converter in the render: shown once.
  const missingFontsWarning =
    missing.length === 0
      ? []
      : [{
          level: 'warning' as const,
          message: `This page uses ${missing.length === 1 ? 'a font' : 'fonts'} that ${missing.length === 1 ? 'is' : 'are'} not loaded, so LVGL draws ${missing.length === 1 ? 'it' : 'them'} in its default font: ${missing.join(', ')}. Open ${missing.length === 1 ? 'its .bin file' : 'their .bin files'} with "Open fonts…"${apiProbe === 'present' ? ", or put them in the preview API's --fonts directory" : ''}.`,
        }];
  const diagnostics = [...structure.problems.map((message) => ({ level: 'warning' as const, message })), ...missingFontsWarning, ...(response?.diagnostics ?? [])].filter(
    (item, position, all) => all.findIndex((other) => other.level === item.level && other.message === item.message) === position,
  );
  const failures: LabelledFailure[] = [
    ...(render.status === 'error' ? [{ kind: 'render' as const, failure: render.failure }] : []),
    ...(loadFailure !== null ? [{ kind: 'load' as const, failure: loadFailure }] : []),
    ...(saveFailure !== null ? [{ kind: 'save' as const, failure: saveFailure }] : []),
    ...(fontsFailure !== null ? [{ kind: 'fonts' as const, failure: fontsFailure }] : []),
    ...(fontFilesFailure !== null ? [{ kind: 'fonts' as const, failure: fontFilesFailure }] : []),
  ];
  // Fonts opened in the page are drawn by the WebAssembly renderer; the preview API's render program reads its own directory.
  const fontsDisabledReason: string | null =
    renderer === null
      ? 'The renderer is still loading'
      : renderer.setFonts === undefined
        ? "This editor is drawing with the preview API's render program, which reads fonts from its --fonts directory; fonts opened here are for the WebAssembly renderer"
        : !rendererUsable
          ? 'The WebAssembly renderer could not be loaded'
          : null;
  const saveState: SaveState = workspace === 'off' ? 'off' : saving === 'saving' ? 'saving' : saving === 'saved' ? 'saved' : 'idle';

  return (
    <div className="flex h-screen flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Toolbar
        fileName={fileName}
        apiState={apiState}
        engine={renderer?.engine ?? null}
        engineNote={rendererNote}
        engineUsable={rendererUsable}
        zoom={zoom}
        canUndo={canUndo(history)}
        canRedo={canRedo(history)}
        editCount={countEdits(sidecar)}
        dirty={dirty}
        saveState={saveState}
        onUndo={undo}
        onRedo={redo}
        onSave={() => void save()}
        onExportIr={exportIr}
        downloaded={downloaded && !dirty}
        onOpenSidecar={(file) => void onOpenSidecar(file)}
        fontKeys={localFonts.map((font) => font.key)}
        fontsDisabledReason={fontsDisabledReason}
        onOpenFonts={(files) => void onOpenFonts(files)}
        onClearFonts={onClearFonts}
        onRevert={revert}
        onOpenFile={(file) => void onOpenFile(file)}
        onLoadExample={() => openIr(EXAMPLE_IR, EXAMPLE_FILE_NAME)}
        onZoomChange={setZoom}
      />
      {storageNotice !== null && !(storageNotice.kind === 'unavailable' && workspace !== 'off') && (
        <StorageNotice notice={storageNotice} onStartFresh={startFresh} onDismiss={() => setStorageNotice(null)} />
      )}
      <main className="grid min-h-0 flex-1 grid-cols-[18rem_1fr_22rem]">
        <aside className="flex min-h-0 flex-col border-r border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
          <AddWidgetBar placement={placement} onAdd={addWidget} />
          <ComponentBar placement={placement} onAdd={addComponent} />
          <div className="min-h-0 flex-1">
            <TreePanel
              rows={shownRows}
              selectedId={selectedId}
              collapsed={collapsed}
              removedIds={removedIds}
              editedNames={editedNames}
              addedNames={addedSet}
              movedNames={movedSet}
              planDrop={planDropOnRow}
              onSelect={select}
              onToggle={toggle}
              onDrop={moveTo}
            />
          </div>
        </aside>
        <div className="min-h-0 min-w-0 bg-[repeating-conic-gradient(#e2e8f0_0%_25%,transparent_0%_50%)] bg-[length:16px_16px] dark:bg-[repeating-conic-gradient(#1e293b_0%_25%,transparent_0%_50%)]">
          <CanvasView
            response={response}
            loading={render.status === 'loading'}
            zoom={zoom}
            selectedName={selectedName}
            editing={editing}
            hint={hint}
            onPick={(name) => select(name === null ? null : (idForName.get(name) ?? null))}
          />
        </div>
        <aside className="min-h-0 divide-y divide-slate-200 overflow-auto border-l border-slate-200 bg-white dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-900">
          <PropertiesPanel
            node={selectedRow?.node ?? null}
            box={selectedBox}
            boxesAvailable={response?.boxes != null}
            sidecar={sidecar}
            removed={selectedRow !== null && removedIds.has(selectedRow.id)}
            removedHere={isRemoved(sidecar, selectedName)}
            knownKeys={knownKeys}
            added={selectedName !== null && addedSet.has(selectedName)}
            steps={steps}
            onStep={onStep}
            onSetAttr={onSetAttr}
            onResetAttr={onResetAttr}
            onRemoveNode={onRemoveNode}
            onRestoreNode={onRestoreNode}
          />
          <DiagnosticsPanel diagnostics={diagnostics} failures={failures} parseErrors={parseErrors} />
        </aside>
      </main>
    </div>
  );
}
