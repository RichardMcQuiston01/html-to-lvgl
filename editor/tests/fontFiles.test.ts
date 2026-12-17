import { describe, expect, it } from 'vitest';
import { FONT_KEY as serverFontKey, MAX_FONT_BYTES as serverMaxFontBytes } from '../../src/fonts-dir.mjs';
import { FONT_KEY, MAX_FONT_BYTES, fontsUsed, looksLikeLvglFont, mergeFonts, missingFonts, readFontFiles, type FontFileSource } from '../src/lib/fontFiles';
import type { IrNode, SidecarOverrides } from '../src/lib/types';

/** Bytes that start like an lv_font_conv binary font: a section length, then the `head` tag. */
const fontBytes = (...rest: number[]): Uint8Array => new Uint8Array([0x30, 0, 0, 0, 0x68, 0x65, 0x61, 0x64, ...rest]);

const source = (name: string, bytes: Uint8Array, size: number = bytes.length): FontFileSource => ({
  name,
  size,
  arrayBuffer: () => Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer),
});

describe('the rules match the preview API\'s fonts directory', () => {
  it('uses the same key pattern and size limit', () => {
    expect(FONT_KEY.source).toBe(serverFontKey.source);
    expect(MAX_FONT_BYTES).toBe(serverMaxFontBytes);
  });
});

describe('looksLikeLvglFont', () => {
  it('recognises the head tag at byte 4 and nothing else', () => {
    expect(looksLikeLvglFont(fontBytes(1, 2))).toBe(true);
    expect(looksLikeLvglFont(new TextEncoder().encode('not a font at all'))).toBe(false);
    expect(looksLikeLvglFont(new Uint8Array([0x68, 0x65, 0x61, 0x64]))).toBe(false);
    expect(looksLikeLvglFont(new Uint8Array())).toBe(false);
  });
});

describe('readFontFiles', () => {
  it('keys a font by its file name without .bin', async () => {
    const result = await readFontFiles([source('liberation_sans_700_28.bin', fontBytes(1)), source('mono-12.BIN', fontBytes(2))]);
    expect(result.skipped).toEqual([]);
    expect(result.fonts.map((font) => font.key)).toEqual(['liberation_sans_700_28', 'mono-12']);
    expect(Array.from(result.fonts[0]?.data ?? [])).toEqual(Array.from(fontBytes(1)));
  });

  it('skips what cannot be a font, each with its reason, and still loads the rest', async () => {
    const result = await readFontFiles([
      source('good_28.bin', fontBytes(1)),
      source('notes.txt', fontBytes(1)),
      source('bad name.bin', fontBytes(1)),
      source('.hidden.bin', fontBytes(1)),
      source('empty_1.bin', new Uint8Array()),
      source('huge_1.bin', fontBytes(1), MAX_FONT_BYTES + 1),
      source('junk_1.bin', new TextEncoder().encode('not a font at all')),
    ]);
    expect(result.fonts.map((font) => font.key)).toEqual(['good_28']);
    const reasons = Object.fromEntries(result.skipped.map((item) => [item.name, item.reason]));
    expect(reasons['notes.txt']).toContain('not a .bin file');
    expect(reasons['bad name.bin']).toContain('not a usable font name');
    expect(reasons['.hidden.bin']).toContain('not a usable font name');
    expect(reasons['empty_1.bin']).toBe('the file is empty');
    expect(reasons['huge_1.bin']).toContain('over the');
    expect(reasons['junk_1.bin']).toContain('not an LVGL binary font');
  });

  it('keeps the later file when two have the same name', async () => {
    const result = await readFontFiles([source('dup_28.bin', fontBytes(1)), source('dup_28.bin', fontBytes(2))]);
    expect(result.fonts).toHaveLength(1);
    expect(result.fonts[0]?.data[8]).toBe(2);
  });
});

describe('mergeFonts', () => {
  const font = (key: string, byte: number) => ({ key, data: new Uint8Array([byte]) });
  it('lets the second set win a key, and sorts by key', () => {
    const merged = mergeFonts([font('b', 1), font('a', 1)], [font('b', 2), font('c', 3)]);
    expect(merged.map((item) => [item.key, item.data[0]])).toEqual([['a', 1], ['b', 2], ['c', 3]]);
  });
});

describe('fontsUsed and missingFonts', () => {
  const node = (attrs: Record<string, string | number | boolean>, children: IrNode[] = []): IrNode => ({ tag: 'lv_obj', attrs, children }) as IrNode;
  const view = node({ name: 'root', style_text_font: 'montserrat_16' }, [
    node({ name: 'title', style_text_font: 'liberation_sans_700_28' }),
    node({ name: 'pressed', 'style_text_font:pressed': 'mono_12' }),
    node({ name: 'panel' }, [node({ name: 'inner', style_text_font: 'inner_font_20' })]),
    node({ name: 'plain', style_text_color: '0x000000' }),
  ]);
  const none: SidecarOverrides = { version: 1, nodes: {} };

  it('collects every font name the page uses, state variants included', () => {
    expect([...fontsUsed(view, none)].sort()).toEqual(['inner_font_20', 'liberation_sans_700_28', 'mono_12', 'montserrat_16']);
  });

  it('follows the sidecar: a changed font counts, a removed attribute and a removed widget do not', () => {
    const sidecar: SidecarOverrides = {
      version: 1,
      nodes: {
        title: { attrs: { style_text_font: 'other_28' } },
        pressed: { attrs: { 'style_text_font:pressed': null } },
        panel: { remove: true },
      },
    };
    expect([...fontsUsed(view, sidecar)].sort()).toEqual(['montserrat_16', 'other_28']);
  });

  it('reports only fonts that are neither built in nor loaded', () => {
    const used = fontsUsed(view, none);
    expect(missingFonts(used, [])).toEqual(['inner_font_20', 'liberation_sans_700_28', 'mono_12']);
    expect(missingFonts(used, ['liberation_sans_700_28', 'mono_12'])).toEqual(['inner_font_20']);
    expect(missingFonts(new Set(['montserrat_48', 'lv_font_default', 'montserrat_17']), [])).toEqual(['montserrat_17']);
  });
});
