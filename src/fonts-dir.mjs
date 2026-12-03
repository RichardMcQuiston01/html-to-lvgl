/**
 * A directory of converted LVGL fonts (`<key>.bin`, what lv_font_conv writes and
 * what `html2lvgl` puts in the `fonts/` folder next to converted output), for
 * the editor's preview. The preview API passes them to the render program and
 * serves them to the editor, so a page that uses a custom typeface previews in
 * it, whichever engine draws the picture.
 *
 * Deliberately narrow, like sidecar-store.mjs:
 *
 *  - a font's key is its file name without `.bin`, and must match
 *    `[A-Za-z0-9_-]{1,100}` (the name the XML refers to it by, so no path
 *    separator, dot or NUL can reach the file system);
 *  - only that one directory is read, no sub-directories;
 *  - a symbolic link, or anything that is not a regular file, is skipped;
 *  - a file over MAX_FONT_BYTES is skipped (a converted font is kilobytes to a few megabytes).
 *
 * Every function returns a value (`{ ok: true, ... }` or `{ ok: false, code,
 * message }`) and never throws for an expected failure.
 */
import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** What a font key may be: the XML's font name (letters, digits, `_` and `-`). */
export const FONT_KEY = /^[A-Za-z0-9_-]{1,100}$/;

/** The largest font file that is listed, served or passed to the render program. */
export const MAX_FONT_BYTES = 16 * 1024 * 1024;

/** @typedef {{ key: string, path: string, bytes: number, mtimeMs: number }} ListedFont */
/** @typedef {{ ok: false, code: string, message: string }} FontsFailure */

/** @param {string} code @param {string} message @returns {FontsFailure} */
const failure = (code, message) => ({ ok: false, code, message });

/**
 * Check a directory is usable as the fonts directory.
 *
 * @param {string} directory
 * @returns {{ ok: true, path: string } | FontsFailure}
 */
export function checkFontsDir(directory) {
  const path = resolve(directory);
  try {
    if (!statSync(path).isDirectory()) return failure('fonts_dir_invalid', `${path} is not a directory`);
  } catch (err) {
    return failure('fonts_dir_invalid', `cannot use ${path} as the fonts directory: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { ok: true, path };
}

/**
 * The fonts in the directory, sorted by key. Read again on every call, so a
 * font converted while the editor is open shows up without restarting.
 *
 * @param {string} directory
 * @returns {{ ok: true, fonts: ListedFont[] } | FontsFailure}
 */
export function listFonts(directory) {
  const root = resolve(directory);
  let names;
  try {
    names = readdirSync(root);
  } catch (err) {
    return failure('fonts_dir_unreadable', `cannot read the fonts directory ${root}: ${err instanceof Error ? err.message : String(err)}`);
  }
  /** @type {ListedFont[]} */
  const fonts = [];
  for (const name of names.sort()) {
    if (!name.endsWith('.bin')) continue;
    const key = name.slice(0, -'.bin'.length);
    if (!FONT_KEY.test(key)) continue;
    const path = join(root, name);
    let info;
    try {
      info = lstatSync(path); // lstat: a link is not followed, so it is not a regular file
    } catch {
      continue; // removed since the listing
    }
    if (!info.isFile() || info.size === 0 || info.size > MAX_FONT_BYTES) continue;
    fonts.push({ key, path, bytes: info.size, mtimeMs: info.mtimeMs });
  }
  return { ok: true, fonts };
}

/**
 * One font's bytes, by key. The key is looked up in the listing, never turned
 * into a path, so nothing outside the directory can be named.
 *
 * @param {string} directory
 * @param {string} key
 * @returns {{ ok: true, data: Buffer, bytes: number } | FontsFailure}
 */
export function readFont(directory, key) {
  if (typeof key !== 'string' || !FONT_KEY.test(key)) {
    return failure('invalid_font_key', `"${String(key).slice(0, 60)}" is not a valid font key: use the font's name in the XML (letters, digits, underscore and hyphen, at most 100 characters)`);
  }
  const listed = listFonts(directory);
  if (!listed.ok) return listed;
  const font = listed.fonts.find((candidate) => candidate.key === key);
  if (font === undefined) return failure('font_not_found', `no font "${key}" in the fonts directory (it holds ${listed.fonts.length === 0 ? 'no fonts' : listed.fonts.map((f) => f.key).join(', ')})`);
  try {
    const data = readFileSync(font.path);
    return { ok: true, data, bytes: data.length };
  } catch (err) {
    return failure('font_read_failed', `cannot read font "${key}": ${err instanceof Error ? err.message : String(err)}`);
  }
}
