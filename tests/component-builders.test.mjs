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
import { COMPONENT_BUILDERS, builderFor, componentOperations, resolveProps } from '../src/component-builders.mjs';
import { validateStructure } from '../src/overrides-structure.mjs';
import { applyOverrides, validateOverrides } from '../src/overrides-core.mjs';
import { emitFromIr, validateIr } from '../src/ir-core.mjs';
import { createDiagnostics } from '../src/diagnostics.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const registry = JSON.parse(readFileSync(join(here, 'golden-editor', 'registry.json'), 'utf8'));
const dashboard = () => JSON.parse(readFileSync(join(here, 'golden-editor', 'ir_dashboard.json'), 'utf8'));
const names = (view) => [view.attrs?.name, ...view.children.flatMap(names)].filter((n) => typeof n === 'string');

test('every builder is for a registry component, and lists the registry\'s props exactly', () => {
  assert.ok(COMPONENT_BUILDERS.length >= 17);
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
  assert.equal(builderFor('tabs'), null);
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
