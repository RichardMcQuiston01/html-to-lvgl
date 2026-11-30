/**
 * Sidecar files on disk: loading one and applying it to a view. The sidecar
 * format, its validation and `applyOverrides` are in overrides-core.mjs, which
 * has no Node imports (the editor runs it in the browser); everything there is
 * re-exported from here, so existing imports of overrides.mjs keep working.
 */
import { existsSync, readFileSync } from 'node:fs';
import { validateOverrides, applyOverrides } from './overrides-core.mjs';

export * from './overrides-core.mjs';

/**
 * Read and validate a sidecar file. Never throws. A missing file is fine
 * (no overrides); an unreadable, malformed or wrong-version one is not ok.
 * @param {string} path
 * @returns {{ ok: boolean, overrides: object | null, errors: string[] }}
 */
export function loadOverrides(path) {
  if (!existsSync(path)) return { ok: true, overrides: null, errors: [] };
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    return { ok: false, overrides: null, errors: [`cannot read ${path}: ${e.message}`] };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { ok: false, overrides: null, errors: [`${path} is not valid JSON: ${e.message}`] };
  }
  const { ok, errors } = validateOverrides(parsed);
  return ok ? { ok: true, overrides: parsed, errors: [] } : { ok: false, overrides: null, errors };
}

/**
 * Load a sidecar and apply it to a view, reporting problems as diagnostics.
 * Shared by the CLI and the watch-mode preview so both build the same output.
 *
 * @param {object} view
 * @param {object} options
 * @param {string} options.path       The sidecar file.
 * @param {boolean} [options.explicit] True when the user named the path, so a missing file is an error.
 * @param {{ add: (entry: object) => unknown }} [options.diagnostics]
 * @returns {{ view: object, applied: boolean }} `applied` is true when the
 *   returned view differs from the input and any rendered XML must be redone.
 */
export function applySidecar(view, { path, explicit = false, diagnostics = null }) {
  const loaded = loadOverrides(path);
  if (!loaded.ok) {
    diagnostics?.add({
      code: 'OVERRIDE_FILE_INVALID',
      message: `Sidecar ${path} was ignored: ${loaded.errors.join('; ')}`,
      fix: `Fix ${path} (expected {"version": 1, "nodes": {"<name>": {"attrs": {...}, "remove": false}}}) and convert again.`,
      source: { file: path },
    });
    return { view, applied: false };
  }
  if (explicit && loaded.overrides === null) {
    diagnostics?.add({
      code: 'OVERRIDE_FILE_INVALID',
      message: `Sidecar ${path} does not exist.`,
      fix: 'Check the --overrides path, or create the file.',
      source: { file: path },
    });
    return { view, applied: false };
  }
  if (!loaded.overrides) return { view, applied: false };
  return { view: applyOverrides(view, loaded.overrides, { diagnostics, file: path }), applied: true };
}

/** The sidecar next to an input file: page.html -> page.lvgl.json. */
export const sidecarFor = (input) => input.replace(/\.[^./\\]+$/, '') + '.lvgl.json';
