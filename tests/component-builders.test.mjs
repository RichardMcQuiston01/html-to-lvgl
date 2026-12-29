/**
 * Component builders (the editor's palette): they agree with the registry's
 * props, check what they are given, make valid sidecar `add` operations with
 * unique names, and what they add converts to XML without a diagnostic.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPONENT_BUILDERS, builderFor, componentOperations, resolveProps, rootTagOf } from '../src/component-builders.mjs';
import { validateStructure, canHold } from '../src/overrides-structure.mjs';
import { applyOverrides, validateOverrides } from '../src/overrides-core.mjs';
import { emitFromIr, validateIr } from '../src/ir-core.mjs';
import { createDiagnostics } from '../src/diagnostics.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const registry = JSON.parse(readFileSync(join(here, 'golden-editor', 'registry.json'), 'utf8'));
const dashboard = () => JSON.parse(readFileSync(join(here, 'golden-editor', 'ir_dashboard.json'), 'utf8'));
const names = (view) => [view.attrs?.name, ...view.children.flatMap(names)].filter((n) => typeof n === 'string');

test('every builder is for a registry component, and lists the registry\'s props exactly', () => {
  assert.ok(COMPONENT_BUILDERS.length >= 27);
  for (const builder of COMPONENT_BUILDERS) {
    const component = registry.components.find((c) => c.name === builder.name);
    assert.ok(component, `${builder.name} is not in the registry`);
    const own = builder.props.filter((p) => p.content !== true);
    // A prop marked unset has a registry default that means "not given"; a builder starts with a useful value instead, so only its default is left out of the comparison.
    const shape = (prop, ignoreDefault) => ({ name: prop.name, type: prop.type, enum: prop.enum, default: ignoreDefault ? null : prop.default });
    const left = Object.keys(builder.leaves ?? {});
    for (const name of left) assert.ok(component.props.some((p) => p.name === name), `${builder.name} leaves out ${name}, which the registry does not have`);
    assert.deepEqual(
      own.map((prop) => shape(prop, prop.unset === true)),
      component.props.filter((p) => !left.includes(p.name)).map((prop) => shape(prop, own.find((o) => o.name === prop.name)?.unset === true)),
      `${builder.name}: props differ from the registry`,
    );
    for (const prop of builder.props.filter((p) => p.content === true)) {
      assert.ok(!component.props.some((p) => p.name === prop.name), `${builder.name}.${prop.name} is marked content but the registry has it`);
    }
  }
});

test('builderFor finds a builder by name, and null for the others', () => {
  assert.equal(builderFor('card')?.name, 'card');
  assert.equal(builderFor('tabs-and-more'), null);
});

test('resolveProps fills in defaults and refuses a wrong type, an unknown prop or a value outside the choices', () => {
  const alert = builderFor('alert');
  const ok = resolveProps(alert, { severity: 'error' });
  assert.deepEqual(ok, { ok: true, props: { severity: 'error', variant: 'standard', message: 'Something happened' } });
  const bad = resolveProps(alert, { severity: 'purple', variant: 3, colour: 'x' });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join('\n'), /no prop "colour"/);
  assert.match(bad.errors.join('\n'), /alert\.severity must be one of "error", "warning", "info", "success", got "purple"/);
  assert.match(bad.errors.join('\n'), /alert\.variant must be text, got 3/);
  const range = resolveProps(builderFor('progress'), { min: 10, max: 10 });
  assert.equal(range.ok, false);
  assert.match(range.errors[0], /progress\.max must be more than min/);
  assert.equal(resolveProps(builderFor('progress'), { value: Number.NaN }).ok, false);
});

for (const builder of COMPONENT_BUILDERS) {
  const variants = [
    {},
    ...builder.props.filter((p) => p.enum !== undefined).flatMap((p) => p.enum.map((choice) => ({ [p.name]: choice }))),
    ...builder.props.filter((p) => p.type === 'bool').map((p) => ({ [p.name]: true })),
  ];
  for (const given of variants) {
    test(`${builder.name} ${JSON.stringify(given)}: valid operations, unique names, converts without a diagnostic`, () => {
      const resolved = resolveProps(builder, given);
      assert.ok(resolved.ok, resolved.ok ? '' : resolved.errors.join('; '));
      const ir = dashboard();
      assert.ok(validateIr(ir).ok);
      const taken = new Set(names(ir.view));
      const operations = componentOperations(builder, resolved.props, 'cards', 1, taken, true);
      assert.deepEqual(validateStructure(operations), []);
      assert.deepEqual(validateOverrides({ version: 2, structure: operations, nodes: {} }), { ok: true, errors: [] });
      const added = operations.map((op) => op.name);
      assert.equal(new Set(added).size, added.length);
      for (const name of added) assert.ok(!taken.has(name), `${name} was already in the page`);
      assert.equal(operations[0].parent, 'cards');
      assert.equal(operations[0].index, 1);
      if (operations[0].attrs['ignore_layout'] !== true) assert.equal('x' in operations[0].attrs, false, 'a flex parent places the widget itself');

      const diagnostics = createDiagnostics();
      const view = applyOverrides(ir.view, { version: 2, structure: operations, nodes: {} }, { diagnostics });
      assert.deepEqual(diagnostics.list(), []);
      for (const name of added) assert.ok(names(view).includes(name));
      const { files } = emitFromIr(ir, { formats: ['xml'], view });
      const xml = files[Object.keys(files).find((f) => f.endsWith('.xml') && f !== 'globals.xml')];
      for (const op of operations) assert.match(xml, new RegExp(`<${op.tag} name="${op.name}"`));
    });
  }
}

test('a second Card in the same page gets its own names', () => {
  const card = builderFor('card');
  const props = resolveProps(card).props;
  const first = componentOperations(card, props, null, 0, new Set(), false);
  const second = componentOperations(card, props, null, 1, new Set(first.map((op) => op.name)), false);
  assert.deepEqual(first.map((op) => op.name), ['card', 'card_title', 'card_text']);
  assert.deepEqual(second.map((op) => op.name), ['card_2', 'card_title_2', 'card_text_2']);
  assert.deepEqual(second.map((op) => op.parent), [null, 'card_2', 'card_2']);
});

test('a parent that does not lay its children out gives the new widget a starting position, and only the root', () => {
  const operations = componentOperations(builderFor('alert'), resolveProps(builderFor('alert')).props, null, 0, new Set(), false);
  assert.deepEqual([operations[0].attrs.x, operations[0].attrs.y], [10, 10]);
  assert.equal('x' in operations[1].attrs, false);
});

test('progress drawn as a snapshot: indeterminate is 40% of the range, a value is kept inside it', () => {
  const progress = builderFor('progress');
  const attrsOf = (given) => componentOperations(progress, resolveProps(progress, given).props, null, 0, new Set(), true)[0].attrs;
  assert.equal(attrsOf({ indeterminate: true }).value, 40);
  assert.equal(attrsOf({ value: 250 }).value, 100);
  assert.equal(attrsOf({ variant: 'circular', value: 75 }).value, 75);
  assert.equal(componentOperations(progress, resolveProps(progress, { variant: 'circular' }).props, null, 0, new Set(), true)[0].tag, 'lv_arc');
});

test('an overlay that is not shown is hidden, and one that is shown is not', () => {
  for (const name of ['snackbar', 'modal', 'drawer', 'menu']) {
    const builder = builderFor(name);
    const attrsOf = (open) => componentOperations(builder, resolveProps(builder, { open }).props, null, 0, new Set(), true)[0].attrs;
    assert.equal(attrsOf(false).hidden, true, `${name} closed`);
    assert.equal('hidden' in attrsOf(true), false, `${name} open`);
    assert.equal(attrsOf(true).ignore_layout, true, `${name} floats over the page`);
  }
});

test('a modal that does not block the page has no backdrop, and a drawer docks to the edge it is given', () => {
  const modal = builderFor('modal');
  const backdrop = (given) => componentOperations(modal, resolveProps(modal, given).props, null, 0, new Set(), true)[0].attrs.style_bg_opa;
  assert.equal(backdrop({}), 128);
  assert.equal(backdrop({ modal: false }), 0);
  const drawer = builderFor('drawer');
  const edge = (anchor) => componentOperations(drawer, resolveProps(drawer, { anchor }).props, null, 0, new Set(), false)[0].attrs;
  assert.deepEqual([edge('left').x, edge('left').y, edge('left').height], [0, 0, 240]);
  assert.deepEqual([edge('right').x, edge('right').width], [104, 216]);
  assert.deepEqual([edge('bottom').y, edge('bottom').width], [120, 320]);
});

test('an accordion hides its body until it is expanded, a menu makes a row per item, and a date picker names its month', () => {
  const accordion = builderFor('accordion');
  const body = (expanded) => componentOperations(accordion, resolveProps(accordion, { expanded }).props, null, 0, new Set(), true).find((op) => op.name === 'accordion_body').attrs;
  assert.equal(body(false).hidden, true);
  assert.equal('hidden' in body(true), false);
  const menu = builderFor('menu');
  const rows = componentOperations(menu, resolveProps(menu, { items: 'One, Two' }).props, null, 0, new Set(), true).filter((op) => op.name.startsWith('menu_item') && op.tag === 'lv_obj');
  assert.equal(rows.length, 2);
  const picker = builderFor('date-picker');
  const parts = componentOperations(picker, resolveProps(picker, { shownYear: 2026, shownMonth: 11, selectedDay: 18 }).props, null, 0, new Set(), true);
  assert.equal(parts.find((op) => op.name === 'picker_title').attrs.text, 'November 2026');
  assert.equal(parts.find((op) => op.name === 'calendar').attrs.today_day, 18);
  const bare = componentOperations(picker, resolveProps(picker, { header: false }).props, null, 0, new Set(), true);
  assert.deepEqual(bare.map((op) => op.name), ['picker', 'calendar']);
  assert.equal('today_day' in bare[1].attrs, false);
  assert.equal(resolveProps(picker, { shownMonth: 13 }).ok, false);
});

test('tabs and bottom navigation are a native tab view: the bar, a page per tab, then a button per tab', () => {
  const tabs = builderFor('tabs');
  const ops = (given) => componentOperations(tabs, resolveProps(tabs, given).props, null, 0, new Set(), true);
  assert.equal(ops({})[0].tag, 'lv_tabview');
  assert.equal(rootTagOf(tabs), 'lv_tabview');
  assert.deepEqual(ops({}).slice(1).filter((op) => op.parent === 'tabs').map((op) => op.tag), [
    'lv_tabview-tab_bar', 'lv_tabview-tab', 'lv_tabview-tab', 'lv_tabview-tab', 'lv_tabview-tab_button', 'lv_tabview-tab_button', 'lv_tabview-tab_button',
  ]);
  assert.deepEqual(ops({}).filter((op) => op.tag === 'lv_tabview-tab_button').map((op) => op.attrs.index), [0, 1, 2]);
  assert.deepEqual(ops({}).filter((op) => op.tag === 'lv_tabview-tab').map((op) => op.attrs.text), ['Overview', 'Specs', 'Reviews']);
  assert.equal(ops({ active: 1 })[0].attrs.active, 1);
  assert.equal(ops({ active: 9 })[0].attrs.active, 2, 'past the end is the last tab');
  assert.equal('tab_bar_position' in ops({})[0].attrs, false);
  assert.equal(ops({ position: 'bottom' })[0].attrs.tab_bar_position, 'bottom');
  const side = ops({ position: 'left' });
  assert.equal(side.find((op) => op.tag === 'lv_tabview-tab_bar').attrs.width, 90);
  assert.equal(side.find((op) => op.tag === 'lv_tabview-tab_button').attrs['style_border_side:checked'], 'right');
  assert.equal(resolveProps(tabs, { active: 1.5 }).ok, false);

  const nav = builderFor('bottom-navigation');
  const navOps = componentOperations(nav, resolveProps(nav, { items: 'A, B', active: 1 }).props, null, 0, new Set(), true);
  assert.equal(navOps[0].tag, 'lv_tabview');
  assert.equal(navOps[0].attrs.tab_bar_position, 'bottom');
  const icons = navOps.filter((op) => op.tag === 'lv_obj');
  assert.deepEqual(icons.map((op) => op.attrs.style_border_color), ['0x6c757d', '0x6c757d'], 'one neutral color: a tap changes the selection, and the icon cannot follow it');
  assert.ok(icons.every((op) => op.attrs.clickable === false), 'an icon must pass the tap up to its button');
  assert.equal(navOps.find((op) => op.tag === 'lv_tabview-tab_button').attrs.flex_flow, 'column_reverse');
  const parentTags = new Map(navOps.map((op) => [op.name, op.tag]));
  for (const op of navOps.slice(1)) assert.ok(canHold(parentTags.get(op.parent), op.tag), `${op.tag} in ${parentTags.get(op.parent)}`);
});

test('a native tab view comes out in every format, with the tab view\'s own calls', () => {
  for (const [name, given] of [['tabs', {}], ['bottom-navigation', {}]]) {
    const builder = builderFor(name);
    const ir = dashboard();
    const operations = componentOperations(builder, resolveProps(builder, given).props, 'cards', 0, new Set(names(ir.view)), true);
    const view = applyOverrides(ir.view, { version: 2, structure: operations, nodes: {} }, { diagnostics: createDiagnostics() });
    const { files } = emitFromIr(ir, { formats: ['xml', 'c', 'py'], view });
    const all = Object.values(files).join('\n');
    assert.match(all, /<lv_tabview-tab_button name="[a-z_0-9]+" index="0"/, name);
    assert.match(all, /lv_tabview_add_tab\(/, name);
    assert.match(all, /lv_tabview_get_tab_button\(/, name);
    assert.match(all, /\.add_tab\(/, name);
  }
});

test('app bar with tabs stays plain widgets: its tabs switch panels elsewhere, with subjects the sidecar cannot add', () => {
  const builder = builderFor('appbar-tabs');
  const operations = componentOperations(builder, resolveProps(builder).props, null, 0, new Set(), true);
  assert.equal(operations.some((op) => op.tag.includes('-')), false);
  assert.match(builder.description, /Plain widgets/);
});

test('every component in the registry has a builder', () => {
  for (const component of registry.components) assert.ok(builderFor(component.name), `${component.name} has no builder`);
});
