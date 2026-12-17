import { useRef } from 'react';
import type { RendererEngine } from '../lib/renderer';

export type ApiState = 'checking' | 'online' | 'offline';

/** `off`: the preview API has no workspace, so there is nowhere to save. */
export type SaveState = 'off' | 'idle' | 'saving' | 'saved' | 'error';

export const ZOOM_LEVELS: readonly number[] = [1, 2, 3, 4];

interface ToolbarProps {
  fileName: string;
  apiState: ApiState;
  /** Which engine draws the picture; null until it has been chosen. */
  engine: RendererEngine | null;
  /** Why WebAssembly is not in use, when it was wanted or tried. */
  engineNote: string | null;
  /** False when the requested engine could not be loaded; the badge then says so. */
  engineUsable: boolean;
  zoom: number;
  canUndo: boolean;
  canRedo: boolean;
  /** Separate changes in the sidecar. */
  editCount: number;
  /** The sidecar differs from the saved one. */
  dirty: boolean;
  saveState: SaveState;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  /** The sidecar was just downloaded and nothing has changed since. */
  downloaded: boolean;
  onOpenSidecar: (file: File) => void;
  /** Download the page with its edits applied as an IR file. */
  onExportIr: () => void;
  /** The keys of the fonts opened in this page. */
  fontKeys: readonly string[];
  /** Why fonts cannot be opened right now, or null when they can. */
  fontsDisabledReason: string | null;
  onOpenFonts: (files: File[]) => void;
  onClearFonts: () => void;
  onRevert: () => void;
  onOpenFile: (file: File) => void;
  onLoadExample: () => void;
  onZoomChange: (zoom: number) => void;
}

const buttonClass = 'rounded border border-slate-300 px-3 py-1 text-xs hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent dark:border-slate-600 dark:hover:bg-slate-800';

/** Why the badge says offline, for someone who has not started one (a static site never has). */
const OFFLINE_HINT = 'No preview API is answering, so pictures are drawn in the browser (when WebAssembly is available). Edits can be downloaded as a sidecar file and opened again, and fonts opened with Open fonts…; saving straight to a file and loading fonts from a directory need html2lvgl --preview-api (reload the editor after starting it).';

const API_BADGE: Record<ApiState, { label: string; className: string }> = {
  checking: { label: 'Preview API: checking', className: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200' },
  online: { label: 'Preview API: online', className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200' },
  offline: { label: 'Preview API: offline', className: 'bg-rose-100 text-rose-800 dark:bg-rose-900 dark:text-rose-200' },
};

export function Toolbar({ fileName, apiState, engine, engineNote, engineUsable, zoom, canUndo, canRedo, editCount, dirty, saveState, onUndo, onRedo, onSave, downloaded, onOpenSidecar, onExportIr, fontKeys, fontsDisabledReason, onOpenFonts, onClearFonts, onRevert, onOpenFile, onLoadExample, onZoomChange }: ToolbarProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const sidecarInput = useRef<HTMLInputElement>(null);
  const fontInput = useRef<HTMLInputElement>(null);
  const badge = API_BADGE[apiState];
  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-700 dark:bg-slate-900">
      <h1 className="text-sm font-semibold tracking-tight">html2lvgl editor</h1>
      <span className="text-xs text-slate-500 dark:text-slate-400" data-testid="file-name">
        {fileName}
      </span>
      <div className="flex items-center gap-1" role="group" aria-label="Edit">
        <button type="button" className={buttonClass} onClick={onUndo} disabled={!canUndo} title="Undo (Ctrl+Z)" data-testid="undo">
          Undo
        </button>
        <button type="button" className={buttonClass} onClick={onRedo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" data-testid="redo">
          Redo
        </button>
        <span className="text-xs text-slate-500 dark:text-slate-400" data-testid="edit-count">
          {editCount === 0 ? 'no edits' : `${editCount} edit${editCount === 1 ? '' : 's'}`}
          {dirty ? ' · unsaved' : ''}
        </span>
        {saveState === 'off' ? (
          // No workspace to save in (a static site, or a preview API started without --workspace): the edits are a file the person keeps.
          <>
            <button
              type="button"
              className={buttonClass}
              onClick={onSave}
              disabled={editCount === 0}
              title={editCount === 0 ? 'No edits to download' : 'Download the edits as <page>.lvgl.json (Ctrl+S). Put it next to the page for html2lvgl, or open it here later. Saving straight to a file needs html2lvgl --preview-api --workspace <dir>.'}
              data-testid="download-sidecar"
            >
              Download sidecar
            </button>
            <input
              ref={sidecarInput}
              type="file"
              accept=".json,application/json"
              className="hidden"
              data-testid="sidecar-input"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file !== undefined) onOpenSidecar(file);
                event.target.value = ''; // choosing the same file again must still fire
              }}
            />
            <button type="button" className={buttonClass} onClick={() => sidecarInput.current?.click()} title="Open a <page>.lvgl.json: its edits replace the current ones (Undo takes them back)" data-testid="open-sidecar">
              Open sidecar…
            </button>
          </>
        ) : (
          <button
            type="button"
            className={buttonClass}
            onClick={onSave}
            disabled={saveState === 'saving' || !dirty}
            title="Save the edits to the sidecar file (Ctrl+S)"
            data-testid="save"
          >
            {saveState === 'saving' ? 'Saving…' : 'Save'}
          </button>
        )}
        <button
          type="button"
          className={buttonClass}
          onClick={onExportIr}
          title="Download the page with its edits applied as <page>.edited.ir.json: an IR file that needs no sidecar (html2lvgl --from-ir builds it as it is). The page's own IR file and sidecar are not changed."
          data-testid="export-ir"
        >
          Export IR
        </button>
        <button type="button" className={buttonClass} onClick={onRevert} disabled={!dirty} title="Discard the edits made since the last save" data-testid="revert">
          Revert
        </button>
        {saveState === 'saved' && !dirty && <span className="text-xs text-emerald-700 dark:text-emerald-300" data-testid="save-status">Saved</span>}
        {saveState === 'off' && downloaded && <span className="text-xs text-emerald-700 dark:text-emerald-300" data-testid="download-status">Downloaded</span>}
      </div>
      <div className="ml-auto flex items-center gap-2">
        <span
          className="rounded bg-slate-200 px-2 py-0.5 text-xs text-slate-700 dark:bg-slate-700 dark:text-slate-200"
          title={engineNote ?? undefined}
          data-testid="engine-badge"
          data-engine={engine ?? 'none'}
          data-usable={String(engineUsable)}
        >
          {engine === null ? 'Renderer: choosing' : engine === 'wasm' ? (engineUsable ? 'Renderer: WebAssembly' : 'Renderer: WebAssembly (not loaded)') : 'Renderer: render program'}
        </span>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          className="hidden"
          data-testid="file-input"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file !== undefined) onOpenFile(file);
            event.target.value = ''; // choosing the same file again must still fire
          }}
        />
        <button type="button" className={buttonClass} onClick={() => fileInput.current?.click()}>
          Open IR file…
        </button>
        <button type="button" className={buttonClass} onClick={onLoadExample}>
          Load example
        </button>
        <input
          ref={fontInput}
          type="file"
          accept=".bin"
          multiple
          className="hidden"
          data-testid="font-input"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            if (files.length > 0) onOpenFonts(files);
            event.target.value = ''; // choosing the same files again must still fire
          }}
        />
        <button
          type="button"
          className={buttonClass}
          onClick={() => fontInput.current?.click()}
          disabled={fontsDisabledReason !== null}
          title={fontsDisabledReason ?? 'Open converted fonts (<key>.bin from lv_font_conv or html2lvgl --font-map), so a page that uses them is drawn in them. The key is the file name without .bin.'}
          data-testid="open-fonts"
        >
          Open fonts…
        </button>
        {fontKeys.length > 0 && (
          <span className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300" title={fontKeys.join(', ')} data-testid="fonts-count">
            Fonts: {fontKeys.length}
            <button type="button" className="rounded px-1 hover:bg-slate-200 dark:hover:bg-slate-700" onClick={onClearFonts} title="Forget the fonts opened here" aria-label="Clear the opened fonts" data-testid="clear-fonts">
              ✕
            </button>
          </span>
        )}
        <label className="flex items-center gap-1 text-xs">
          Zoom
          <select
            className="rounded border border-slate-300 bg-white px-1 py-0.5 dark:border-slate-600 dark:bg-slate-800"
            value={zoom}
            onChange={(event) => onZoomChange(Number(event.target.value))}
            data-testid="zoom"
          >
            {ZOOM_LEVELS.map((level) => (
              <option key={level} value={level}>{`${level}x`}</option>
            ))}
          </select>
        </label>
        <span className={`rounded-full px-2 py-0.5 text-xs ${badge.className}`} title={apiState === 'offline' ? OFFLINE_HINT : undefined} data-testid="api-state">
          {badge.label}
        </span>
      </div>
    </header>
  );
}
