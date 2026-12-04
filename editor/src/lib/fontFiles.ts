import type { FontData, IrNode, SidecarOverrides } from './types';

/**
 * Converted LVGL fonts the person opens in the page (`<key>.bin`, what `lv_font_conv --format bin` writes and what
 * `html2lvgl --font-map` puts in its `fonts/` folder). The key is the file name without `.bin`, which is the name a
 * page's XML uses (`style_text_font="liberation_sans_700_28"`).
 */

/** What a font key may be: the same rule the preview API applies to its `--fonts` directory (src/fonts-dir.mjs). */
export const FONT_KEY: RegExp = /^[A-Za-z0-9_-]{1,100}$/;

/** The largest font file that is accepted; the preview API's fonts directory has the same limit. */
export const MAX_FONT_BYTES: number = 16 * 1024 * 1024;

/** Fonts LVGL has built in, which a page may name without any file (`spike/wasm/api.c` registers them). */
const BUILTIN_SIZES: readonly number[] = [10, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 40, 48];
const BUILTIN_FONTS: ReadonlySet<string> = new Set(['lv_font_default', ...BUILTIN_SIZES.map((size) => `montserrat_${size}`)]);

/** The part of a browser `File` this needs, so a test can pass plain objects. */
export interface FontFileSource {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface SkippedFont {
  name: string;
  reason: string;
}

export interface FontFilesResult {
  fonts: FontData[];
  skipped: SkippedFont[];
}

/** Is this the start of an lv_font_conv binary font? Its first section is `head`, tagged at byte 4 (compressed or not). */
export function looksLikeLvglFont(data: Uint8Array): boolean {
  return data.length >= 8 && data[4] === 0x68 && data[5] === 0x65 && data[6] === 0x61 && data[7] === 0x64;
}

/**
 * Read the font files a person chose. A file that cannot be a font is skipped with the reason, so the rest still load
 * (and a wrong file never reaches LVGL, where a malformed font can stop the module).
 */
export async function readFontFiles(files: readonly FontFileSource[]): Promise<FontFilesResult> {
  const fonts = new Map<string, FontData>();
  const skipped: SkippedFont[] = [];
  for (const file of files) {
    if (!file.name.toLowerCase().endsWith('.bin')) {
      skipped.push({ name: file.name, reason: 'not a .bin file (convert a font with lv_font_conv --format bin, or html2lvgl --font-map)' });
      continue;
    }
    const key: string = file.name.slice(0, -'.bin'.length);
    if (!FONT_KEY.test(key)) {
      skipped.push({ name: file.name, reason: `"${key}" is not a usable font name: use the name the page's XML gives (letters, digits, underscore and hyphen, at most 100 characters)` });
      continue;
    }
    if (file.size === 0) {
      skipped.push({ name: file.name, reason: 'the file is empty' });
      continue;
    }
    if (file.size > MAX_FONT_BYTES) {
      skipped.push({ name: file.name, reason: `${file.size} bytes is over the ${MAX_FONT_BYTES}-byte limit` });
      continue;
    }
    const data = new Uint8Array(await file.arrayBuffer());
    if (!looksLikeLvglFont(data)) {
      skipped.push({ name: file.name, reason: 'not an LVGL binary font (expected the output of lv_font_conv --format bin)' });
      continue;
    }
    fonts.set(key, { key, data }); // the same name twice: the later file wins
  }
  return { fonts: [...fonts.values()], skipped };
}

/** The fonts of two sets together, sorted by key so the same fonts always give the same list; `override` wins on a key in both. */
export function mergeFonts(base: readonly FontData[], override: readonly FontData[]): FontData[] {
  const merged = new Map<string, FontData>();
  for (const font of base) merged.set(font.key, font);
  for (const font of override) merged.set(font.key, font);
  return [...merged.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

const FONT_ATTRIBUTE: RegExp = /^style_text_font(:[a-z_]+)?$/;

/**
 * The font names a page uses once the sidecar's attribute changes are applied: every `style_text_font` (with or
 * without a state suffix) on a widget that is not removed. A sidecar value of null removes the attribute.
 */
export function fontsUsed(view: IrNode, sidecar: SidecarOverrides): Set<string> {
  const used = new Set<string>();
  const visit = (node: IrNode): void => {
    const name: unknown = node.attrs['name'];
    const override = typeof name === 'string' ? sidecar.nodes[name] : undefined;
    if (override?.remove === true) return; // a removed widget takes its children with it
    const attrs: Record<string, unknown> = { ...node.attrs, ...(override?.attrs ?? {}) };
    for (const [key, value] of Object.entries(attrs)) {
      if (FONT_ATTRIBUTE.test(key) && typeof value === 'string' && value !== '') used.add(value);
    }
    for (const child of node.children) visit(child);
  };
  visit(view);
  return used;
}

/** The fonts a page names that are neither built in nor loaded, sorted. */
export function missingFonts(used: ReadonlySet<string>, loadedKeys: Iterable<string>): string[] {
  const loaded = new Set<string>(loadedKeys);
  return [...used].filter((font) => !BUILTIN_FONTS.has(font) && !loaded.has(font)).sort();
}
