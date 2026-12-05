/**
 * Component builders: from a component's props to the widgets that make it, so
 * the editor's palette can drop a new Card, Alert, Chip, Badge, Divider or
 * Progress into a page.
 *
 * The registry's `build(node, ctx)` turns a browser-measured node into IR; there
 * is no function the other way round. A builder is that function for the
 * components below. It does not touch the IR directly: it describes a small
 * tree of widgets, and {@link componentOperations} turns the tree into the
 * sidecar's own `add` operations (version 2), one per widget, parents first.
 * That keeps one mechanism for everything the editor adds: the converter
 * applies them, Undo takes them back, and `Download sidecar` carries them.
 *
 * What a builder makes mirrors what the converter makes for the same component
 * (tests/golden/*.xml): the same tags, the same attribute names and the same
 * colors, so a dropped Alert looks like a converted one. It is not a second
 * recognizer: nothing here reads HTML, and the widgets carry no marker that
 * says they came from a component.
 *
 * Each builder lists its props. The props the registry exports for the same
 * component must appear here with the same type, default and choices (except
 * that where the registry's default is empty text, meaning "taken from the
 * children", a builder starts with visible text); a builder may add content props (a title, a message) the registry has no use
 * for, because a recognized component takes that text from its children.
 * tests/component-builders.test.mjs holds the two together.
 *
 * Pure: no file system, no Node APIs, no imports, so the editor can import it.
 */

/**
 * @typedef {object} BuilderProp
 * @property {string} name
 * @property {'string' | 'bool' | 'number' | 'color'} type
 * @property {string | number | boolean} default
 * @property {Array<string | number>} [enum]
 * @property {string} label    Shown next to the field.
 * @property {boolean} [content]  True for a prop the registry does not have (text the component's children carry).
 *
 * @typedef {Record<string, string | number | boolean>} Props
 * @typedef {Record<string, string | number | boolean>} Attrs
 *
 * @typedef {object} WidgetSpec
 * @property {string} name     The base of the widget's name; made unique when added.
 * @property {string} tag
 * @property {Attrs} attrs
 * @property {WidgetSpec[]} [children]
 *
 * @typedef {object} ComponentBuilder
 * @property {string} name         As in the registry.
 * @property {string} label        Shown on the palette button.
 * @property {string} description
 * @property {BuilderProp[]} props
 * @property {(props: Props) => WidgetSpec} build  Takes props already checked by {@link resolveProps}.
 *
 * @typedef {object} AddOperation
 * @property {'add'} op
 * @property {string} name
 * @property {string} tag
 * @property {string | null} parent
 * @property {number} index
 * @property {Attrs} attrs
 */

const BOX = Object.freeze({ style_border_width: 0, style_radius: 0, style_shadow_width: 0, style_pad_all: 0, scrollable: false });

/** A rough width in pixels for a text at a font size: a label has no measured size here, so the box around it is estimated. */
const textWidth = (/** @type {string} */ text, /** @type {number} */ fontSize) => Math.ceil([...text].length * fontSize * 0.6);

/** @param {unknown} value @param {number} fallback */
const finite = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** Material UI's alert colors by severity: [surface, border, text, strong]. */
const SEVERITY = {
  error: ['0xfef2f2', '0xfca5a5', '0x991b1b', '0xd32f2f'],
  warning: ['0xfff4e5', '0xffd9a0', '0x663c00', '0xed6c02'],
  info: ['0xe5f6fd', '0x9dd6f3', '0x014361', '0x0288d1'],
  success: ['0xf0fdf4', '0xbbf7d0', '0x166534', '0x2e7d32'],
};

/** @type {ComponentBuilder} */
const card = {
  name: 'card',
  label: 'Card',
  description: 'A raised or outlined surface with a title and a line of text.',
  props: [
    { name: 'variant', type: 'string', default: 'elevation', enum: ['elevation', 'outlined'], label: 'Variant' },
    { name: 'title', type: 'string', default: 'Card title', label: 'Title', content: true },
    { name: 'text', type: 'string', default: 'Card text', label: 'Text', content: true },
  ],
  build: (props) => {
    const outlined = props['variant'] === 'outlined';
    return {
      name: 'card',
      tag: 'lv_obj',
      attrs: {
        width: 280, height: 76, style_bg_color: '0xffffff',
        ...(outlined
          ? { style_border_width: 1, style_border_color: '0xe0e0e0', style_shadow_width: 0 }
          : { style_border_width: 0, style_shadow_color: '0x000000', style_shadow_opa: 31, style_shadow_width: 8, style_shadow_offset_y: 1 }),
        style_radius: 4, style_pad_all: 12, flex_flow: 'column', style_pad_row: 4, scrollable: false,
      },
      children: [
        { name: 'card_title', tag: 'lv_label', attrs: { text: String(props['title']), style_text_font: 'montserrat_14', style_text_color: '0x212121' } },
        { name: 'card_text', tag: 'lv_label', attrs: { text: String(props['text']), style_text_font: 'montserrat_12', style_text_color: '0x666666' } },
      ],
    };
  },
};

/** @type {ComponentBuilder} */
const alert = {
  name: 'alert',
  label: 'Alert',
  description: 'A message on a colored surface, in the severity\'s colors.',
  props: [
    { name: 'severity', type: 'string', default: 'info', enum: ['error', 'warning', 'info', 'success'], label: 'Severity' },
    { name: 'variant', type: 'string', default: 'standard', enum: ['standard', 'filled', 'outlined'], label: 'Variant' },
    { name: 'message', type: 'string', default: 'Something happened', label: 'Message', content: true },
  ],
  build: (props) => {
    const [surface, border, text, strong] = SEVERITY[/** @type {keyof typeof SEVERITY} */ (props['severity'])] ?? SEVERITY.info;
    const variant = props['variant'];
    const look =
      variant === 'filled'
        ? { style_bg_color: strong, style_border_width: 0, textColor: '0xffffff' }
        : variant === 'outlined'
          ? { style_bg_color: '0xffffff', style_border_width: 1, style_border_color: border, textColor: text }
          : { style_bg_color: surface, style_border_width: 0, textColor: text };
    const { textColor, ...surfaceAttrs } = look;
    return {
      name: 'alert',
      tag: 'lv_obj',
      attrs: {
        width: 300, height: 40, ...surfaceAttrs, style_radius: 4, style_shadow_width: 0,
        style_pad_left: 16, style_pad_right: 16, style_pad_top: 6, style_pad_bottom: 6,
        flex_flow: 'row', style_flex_cross_place: 'center', style_pad_column: 8, scrollable: false,
      },
      children: [{ name: 'alert_message', tag: 'lv_label', attrs: { text: String(props['message']), flex_grow: 1, style_text_font: 'montserrat_14', style_text_color: textColor } }],
    };
  },
};

/** @type {ComponentBuilder} */
const chip = {
  name: 'chip',
  label: 'Chip',
  description: 'A small rounded tag with a label.',
  props: [
    { name: 'label', type: 'string', default: 'Chip', label: 'Label' },
    { name: 'variant', type: 'string', default: 'filled', enum: ['filled', 'outlined'], label: 'Variant' },
  ],
  build: (props) => {
    const label = String(props['label']);
    const outlined = props['variant'] === 'outlined';
    return {
      name: 'chip',
      tag: 'lv_obj',
      attrs: {
        width: Math.max(40, textWidth(label, 12) + 24), height: 28,
        ...(outlined ? { style_bg_opa: 0, style_border_width: 1, style_border_color: '0x94a3b8' } : { style_bg_color: '0xe0e7ff', style_border_width: 0 }),
        style_radius: 14, style_shadow_width: 0, style_pad_all: 0, scrollable: false,
      },
      children: [
        { name: 'chip_label', tag: 'lv_label', attrs: { text: label, align: 'center', style_text_font: 'montserrat_12', style_text_color: outlined ? '0x334155' : '0x312e81', style_text_align: 'center' } },
      ],
    };
  },
};

/** @type {ComponentBuilder} */
const badge = {
  name: 'badge',
  label: 'Badge',
  description: 'A count or a dot. The element it sits on is not part of it.',
  props: [
    { name: 'content', type: 'string', default: '4', label: 'Content' },
    { name: 'variant', type: 'string', default: 'standard', enum: ['standard', 'dot'], label: 'Variant' },
  ],
  build: (props) => {
    if (props['variant'] === 'dot') {
      return { name: 'badge', tag: 'lv_obj', attrs: { width: 10, height: 10, style_bg_color: '0x16a34a', ...BOX, style_radius: 5 } };
    }
    const content = String(props['content']);
    return {
      name: 'badge',
      tag: 'lv_obj',
      attrs: { width: Math.max(18, textWidth(content, 10) + 12), height: 18, style_bg_color: '0xdc2626', ...BOX, style_radius: 9 },
      children: [{ name: 'badge_count', tag: 'lv_label', attrs: { text: content, align: 'center', style_text_font: 'montserrat_10', style_text_color: '0xffffff', style_text_align: 'center' } }],
    };
  },
};

/** @type {ComponentBuilder} */
const divider = {
  name: 'divider',
  label: 'Divider',
  description: 'A thin rule, across or down.',
  props: [{ name: 'orientation', type: 'string', default: 'horizontal', enum: ['horizontal', 'vertical'], label: 'Orientation' }],
  build: (props) => ({
    name: 'divider',
    tag: 'lv_obj',
    attrs: { ...(props['orientation'] === 'vertical' ? { width: 1, height: 24 } : { width: 280, height: 1 }), style_bg_color: '0xbdbdbd', ...BOX },
  }),
};

/** @type {ComponentBuilder} */
const progress = {
  name: 'progress',
  label: 'Progress',
  description: 'A progress bar, or a ring. Indeterminate is drawn as a snapshot, 40% full.',
  props: [
    { name: 'variant', type: 'string', default: 'linear', enum: ['linear', 'circular'], label: 'Variant' },
    { name: 'value', type: 'number', default: 0, label: 'Value' },
    { name: 'min', type: 'number', default: 0, label: 'Min' },
    { name: 'max', type: 'number', default: 100, label: 'Max' },
    { name: 'indeterminate', type: 'bool', default: false, label: 'Indeterminate' },
  ],
  build: (props) => {
    const min = finite(props['min'], 0);
    const max = finite(props['max'], 100);
    const value = props['indeterminate'] === true ? min + (max - min) * 0.4 : Math.min(max, Math.max(min, finite(props['value'], min)));
    if (props['variant'] === 'circular') {
      return {
        name: 'progress',
        tag: 'lv_arc',
        attrs: {
          width: 40, height: 40, bg_start_angle: 0, bg_end_angle: 360, rotation: 270, min_value: min, max_value: max, value, clickable: false,
          style_bg_opa: 0, style_border_width: 0, style_pad_all: 0, style_arc_opa: 0, style_arc_width: 3, style_arc_rounded: false,
          'style_arc_width:indicator': 3, 'style_arc_rounded:indicator': false, 'style_arc_color:indicator': '0x1976d2',
          'style_bg_opa:knob': 0, 'style_pad_all:knob': 0,
        },
      };
    }
    return {
      name: 'progress',
      tag: 'lv_bar',
      attrs: {
        width: 280, height: 8, min_value: min, max_value: max, value,
        style_bg_color: '0xbbdefb', style_bg_opa: 255, style_radius: 4, 'style_bg_color:indicator': '0x1976d2', 'style_radius:indicator': 4,
      },
    };
  },
};

/** The components the editor can build, in palette order. */
export const COMPONENT_BUILDERS = Object.freeze([card, alert, chip, badge, divider, progress]);

/** The builder for a component, or null. @param {string} name */
export const builderFor = (name) => COMPONENT_BUILDERS.find((builder) => builder.name === name) ?? null;

/**
 * Check props against a builder and fill in the defaults. A value of the wrong
 * type, or outside a prop's choices, is an error, never silently replaced.
 *
 * @param {ComponentBuilder} builder
 * @param {Record<string, unknown>} [given]
 * @returns {{ ok: true, props: Props } | { ok: false, errors: string[] }}
 */
export function resolveProps(builder, given = {}) {
  /** @type {string[]} */
  const errors = [];
  /** @type {Props} */
  const props = {};
  const known = new Set(builder.props.map((prop) => prop.name));
  for (const key of Object.keys(given)) {
    if (!known.has(key)) errors.push(`${builder.name} has no prop "${key}" (it has ${[...known].join(', ')})`);
  }
  for (const prop of builder.props) {
    const value = Object.hasOwn(given, prop.name) ? given[prop.name] : prop.default;
    const at = `${builder.name}.${prop.name}`;
    if (prop.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) errors.push(`${at} must be a number, got ${JSON.stringify(value) ?? 'nothing'}`);
    } else if (prop.type === 'bool') {
      if (typeof value !== 'boolean') errors.push(`${at} must be true or false, got ${JSON.stringify(value) ?? 'nothing'}`);
    } else if (typeof value !== 'string') {
      errors.push(`${at} must be text, got ${JSON.stringify(value) ?? 'nothing'}`);
    }
    if (prop.enum !== undefined && !prop.enum.includes(/** @type {string | number} */ (value))) {
      errors.push(`${at} must be one of ${prop.enum.map((choice) => JSON.stringify(choice)).join(', ')}, got ${JSON.stringify(value) ?? 'nothing'}`);
    }
    props[prop.name] = /** @type {string | number | boolean} */ (value);
  }
  if (builder.name === 'progress' && typeof props['min'] === 'number' && typeof props['max'] === 'number' && props['max'] <= props['min']) {
    errors.push(`progress.max must be more than min (${props['min']}), got ${props['max']}`);
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, props };
}

/** `base`, or `base_2`, `base_3`, ... the first one not in `taken`. */
function uniqueName(/** @type {string} */ base, /** @type {ReadonlySet<string>} */ taken) {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}_${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * The sidecar `add` operations that put a component inside `parent` at `index`:
 * the component's root first, then its parts, each after the widget that holds
 * it. Names are made unique against `taken` (every name already in the page)
 * and each other. A parent that places its children itself (`parentIsFlex`)
 * gets none of its own; otherwise the root starts at 10, 10.
 *
 * @param {ComponentBuilder} builder
 * @param {Props} props  Already resolved with {@link resolveProps}.
 * @param {string | null} parent
 * @param {number} index
 * @param {ReadonlySet<string>} taken
 * @param {boolean} parentIsFlex
 * @returns {AddOperation[]}
 */
export function componentOperations(builder, props, parent, index, taken, parentIsFlex) {
  const root = builder.build(props);
  const used = new Set(taken);
  /** @type {AddOperation[]} */
  const operations = [];
  /** @param {WidgetSpec} spec @param {string | null} holder @param {number} at @param {boolean} isRoot */
  const add = (spec, holder, at, isRoot) => {
    const name = uniqueName(spec.name, used);
    used.add(name);
    const attrs = isRoot && !parentIsFlex ? { ...spec.attrs, x: 10, y: 10 } : { ...spec.attrs };
    operations.push({ op: 'add', name, tag: spec.tag, parent: holder, index: at, attrs });
    (spec.children ?? []).forEach((child, position) => add(child, name, position, false));
  };
  add(root, parent, index, true);
  return operations;
}
