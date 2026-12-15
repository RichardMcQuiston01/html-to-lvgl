import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emitFromIr, importIr, stringifyIr } from '../../src/ir-core.mjs';
import { applyOverrides } from '../../src/overrides-core.mjs';
import type { StructureNode } from '../../src/overrides-structure.mjs';
import { editedIr, editedIrFileName } from '../src/lib/irExport';
import { emptySidecar, withAttr, withRemoved, withStructure } from '../src/lib/sidecar';
import type { IrDocument, SidecarOverrides } from '../src/lib/types';

const irFile: string = join(__dirname, '../../tests/golden-editor/ir_dashboard.json');
const readIr = (): IrDocument => JSON.parse(readFileSync(irFile, 'utf8')) as IrDocument;

/** Edits of every kind: an added widget (with an attribute override on it), a move, an attribute change and a removal. */
const edited = (): SidecarOverrides => {
  let sidecar: SidecarOverrides = withStructure(emptySidecar(), [
    { op: 'add', name: 'note', tag: 'lv_label', parent: 'cards', index: 0, attrs: { text: 'Added' } },
    { op: 'move', name: 'usage_label', parent: null, index: 0 },
  ]);
  sidecar = withAttr(sidecar, 'note', 'text', 'Changed');
  sidecar = withAttr(sidecar, 'topbar', 'height', 40);
  return withRemoved(sidecar, 'bar', true);
};

const xmlOf = (ir: IrDocument, view?: StructureNode): string => {
  const { files } = emitFromIr(importIr(ir), view === undefined ? { formats: ['xml'] } : { formats: ['xml'], view });
  return files[`${ir.name}.xml`] ?? '';
};

describe('editedIr', () => {
  it('without edits is the IR file itself, byte for byte', () => {
    const result = editedIr(readIr(), emptySidecar());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toBe(stringifyIr(readIr()));
    expect(result.edits).toBe(0);
    expect(result.skipped).toEqual([]);
  });

  it('puts every kind of edit into the tree, and the result converts to the XML of the page with the sidecar', () => {
    const sidecar = edited();
    const result = editedIr(readIr(), sidecar);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const saved = JSON.parse(result.text) as IrDocument;
    const names: string[] = [];
    const walk = (node: IrDocument['view']): void => {
      if (typeof node.attrs['name'] === 'string') names.push(node.attrs['name']);
      node.children.forEach(walk);
    };
    walk(saved.view);
    expect(names).toContain('note');
    expect(names).not.toContain('bar');

    // The converter's view of the page with the sidecar is the saved IR's own view, so both give the same XML.
    const viaSidecar = applyOverrides(readIr().view as unknown as StructureNode, sidecar);
    expect(xmlOf(saved)).toBe(xmlOf(readIr(), viaSidecar));
    expect(xmlOf(saved)).toMatch(/name="note"[^>]*text="Changed"/);
    expect(xmlOf(saved)).not.toMatch(/name="bar"/);
    expect(result.edits).toBeGreaterThan(0);
  });

  it('does not change the IR it was given', () => {
    const ir = readIr();
    const before = JSON.stringify(ir);
    editedIr(ir, edited());
    expect(JSON.stringify(ir)).toBe(before);
  });

  it('keeps the rest of the document (name, subjects, assets, timelines) as it was', () => {
    const result = editedIr(readIr(), edited());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const saved = JSON.parse(result.text) as Record<string, unknown>;
    const original = readIr() as unknown as Record<string, unknown>;
    for (const key of Object.keys(original).filter((k) => k !== 'view')) expect(saved[key]).toEqual(original[key]);
  });

  it('reports an edit it could not apply, as the converter does, and still writes the rest', () => {
    const sidecar = withStructure(emptySidecar(), [
      { op: 'move', name: 'gone', parent: null, index: 0 },
      { op: 'add', name: 'note', tag: 'lv_label', parent: 'cards', index: 0 },
    ]);
    const result = editedIr(readIr(), sidecar);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]).toMatch(/no widget named "gone"/);
    expect(result.text).toContain('"note"');
  });

  it('refuses edits that are not a valid sidecar, saying why', () => {
    const result = editedIr(readIr(), { version: 1, nodes: { card: { attrs: { width: { nested: 1 } } } } } as unknown as SidecarOverrides);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toMatch(/not a valid sidecar/);
    expect(result.errors.join('\n')).toMatch(/card\.attrs\.width/);
  });

  it('keeps the first of two widgets added with one name and reports the second, so the result never has two', () => {
    const sidecar = withStructure(emptySidecar(), [
      { op: 'add', name: 'twin', tag: 'lv_label', parent: null, index: 0 },
      { op: 'add', name: 'twin', tag: 'lv_label', parent: null, index: 0 },
    ]);
    const result = editedIr(readIr(), sidecar);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.skipped.length).toBeGreaterThan(0);
    expect((result.text.match(/"name": "twin"/g) ?? []).length).toBe(1);
  });
});

describe('editedIrFileName', () => {
  it('is not the name html2lvgl pairs with the page\'s sidecar, so the edits are never applied twice', () => {
    expect(editedIrFileName('dashboard')).toBe('dashboard.edited.ir.json');
    // page.ir.json pairs with page.lvgl.json (sidecarForIr strips ".ir.json"); this one would look for dashboard.edited.lvgl.json
    expect(editedIrFileName('dashboard').replace(/\.ir\.json$/i, '.json')).not.toBe('dashboard.json');
  });
});
