import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { writeSidecar } from '../../src/sidecar-store.mjs';
import { MAX_SIDECAR_BYTES, parseSidecarText, sidecarFileName, sidecarToText } from '../src/lib/sidecarFile';
import type { SidecarOverrides } from '../src/lib/types';

const scratch: string = mkdtempSync(join(tmpdir(), 'sidecar-file-test-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const attributesOnly: SidecarOverrides = { version: 1, nodes: { card: { attrs: { height: 90, style_bg_color: '0x123456' } }, label: { remove: true } } };
const withStructure: SidecarOverrides = {
  version: 2,
  nodes: { added_box: { attrs: { width: 40 } } },
  structure: [
    { op: 'add', name: 'added_box', tag: 'lv_obj', parent: 'card', index: 0, attrs: { x: 10, y: 10 } },
    { op: 'move', name: 'label', parent: null, index: 1 },
  ],
};

describe('sidecarToText', () => {
  it('is the very file the preview API writes for the same sidecar', () => {
    const cases: [string, SidecarOverrides][] = [
      ['empty', { version: 1, nodes: {} }],
      ['attributes only', attributesOnly],
      ['with structure (version 2)', withStructure],
    ];
    for (const [label, sidecar] of cases) {
      const written = writeSidecar(scratch, 'page', sidecar);
      expect(written.ok, label).toBe(true);
      expect(sidecarToText(sidecar), label).toBe(readFileSync(join(scratch, 'page.lvgl.json'), 'utf8'));
    }
  });

  it('writes the lowest version that fits, as the preview API does', () => {
    const claimsTwo: SidecarOverrides = { version: 2, nodes: attributesOnly.nodes };
    expect(JSON.parse(sidecarToText(claimsTwo)).version).toBe(1);
    expect(JSON.parse(sidecarToText({ ...withStructure, version: 1 })).version).toBe(2);
    writeSidecar(scratch, 'claims', claimsTwo);
    expect(sidecarToText(claimsTwo)).toBe(readFileSync(join(scratch, 'claims.lvgl.json'), 'utf8'));
  });

  it('puts version first and ends with a newline', () => {
    const text = sidecarToText(attributesOnly);
    expect(text.startsWith('{\n  "version": 1,\n')).toBe(true);
    expect(text.endsWith('}\n')).toBe(true);
  });
});

describe('parseSidecarText', () => {
  it('reads back what sidecarToText wrote', () => {
    for (const sidecar of [attributesOnly, withStructure, { version: 1, nodes: {} } as SidecarOverrides]) {
      const parsed = parseSidecarText(sidecarToText(sidecar), 'page.lvgl.json');
      expect(parsed).toEqual({ ok: true, sidecar });
    }
  });

  it('says a file that is not JSON is not JSON, with the reason and the file name', () => {
    const parsed = parseSidecarText('{ nope', 'broken.lvgl.json');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.message).toContain('broken.lvgl.json is not valid JSON');
      expect(parsed.errors).toEqual([]);
    }
  });

  it('lists every problem with a document that is JSON but not a sidecar', () => {
    const parsed = parseSidecarText(JSON.stringify({ version: 9, nodes: { a: { attrs: { 'bad key': 1 }, remove: 'yes' } } }), 'x.lvgl.json');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.message).toBe('x.lvgl.json is not a valid sidecar');
      expect(parsed.errors.length).toBeGreaterThanOrEqual(2);
    }
    const notObject = parseSidecarText('[1, 2]', 'list.json');
    expect(notObject.ok).toBe(false);
  });

  it('refuses a file over the size limit before parsing it', () => {
    const parsed = parseSidecarText(`{"version":1,"nodes":{},"pad":"${'x'.repeat(MAX_SIDECAR_BYTES)}"}`, 'big.lvgl.json');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.message).toContain('over the');
  });
});

describe('sidecarFileName', () => {
  it('is the name the converter looks for next to a page', () => {
    expect(sidecarFileName('dashboard')).toBe('dashboard.lvgl.json');
  });
});
