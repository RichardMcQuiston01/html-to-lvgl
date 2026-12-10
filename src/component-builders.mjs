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
 * a prop marked `unset`, whose registry default means "not given", where a
 * builder starts with a useful value; and a prop listed in `leaves`, which the
 * builder cannot make); a builder may add content props (a title, a message) the registry has no use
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
 * @property {boolean} [unset]    True when the registry's default means "not given" (empty text, or 0 for a count); the builder starts with a useful value instead.
 * @property {number} [min]       For a number: the lowest value accepted.
 * @property {number} [max]       For a number: the highest value accepted.
 * @property {boolean} [integer]  For a number: whole numbers only.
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
 * @property {Record<string, string>} [leaves]  Registry props the builder does not offer, each with the reason.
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
    { name: 'label', type: 'string', default: 'Chip', label: 'Label', unset: true },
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
    { name: 'content', type: 'string', default: '4', label: 'Content', unset: true },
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

/** A transparent box that only lays its children out. */
const LAYOUT = Object.freeze({ style_bg_opa: 0, style_border_width: 0, style_radius: 0, style_shadow_width: 0, style_pad_all: 0, scrollable: false });
const CENTERED = Object.freeze({ flex_flow: 'row', style_flex_main_place: 'center', style_flex_cross_place: 'center', style_flex_track_place: 'center' });

/** Text split at commas into trimmed, non-empty items. @param {unknown} text @returns {string[]} */
const itemsOf = (text) => String(text).split(',').map((item) => item.trim()).filter((item) => item !== '');

/** @type {ComponentBuilder} */
const paper = {
  name: 'paper',
  label: 'Paper',
  description: 'A plain surface with a line of text.',
  props: [
    { name: 'variant', type: 'string', default: 'elevation', enum: ['elevation', 'outlined'], label: 'Variant' },
    { name: 'text', type: 'string', default: 'Paper', label: 'Text', content: true },
  ],
  build: (props) => ({
    name: 'paper',
    tag: 'lv_obj',
    attrs: {
      width: 280, height: 40, style_bg_color: '0xffffff',
      ...(props['variant'] === 'outlined'
        ? { style_border_width: 1, style_border_color: '0xe0e0e0', style_shadow_width: 0 }
        : { style_border_width: 0, style_shadow_color: '0x000000', style_shadow_opa: 31, style_shadow_width: 3, style_shadow_offset_y: 1 }),
      style_radius: 4, style_pad_all: 0, scrollable: false,
    },
    children: [{ name: 'paper_text', tag: 'lv_label', attrs: { align: 'left_mid', x: 12, text: String(props['text']), style_text_font: 'montserrat_12', style_text_color: '0x000000' } }],
  }),
};

/** @type {ComponentBuilder} */
const avatar = {
  name: 'avatar',
  label: 'Avatar',
  description: 'A colored circle or square with initials.',
  props: [
    { name: 'shape', type: 'string', default: 'circular', enum: ['circular', 'rounded', 'square'], label: 'Shape' },
    { name: 'initials', type: 'string', default: 'AB', label: 'Initials', unset: true },
  ],
  leaves: { src: 'a picture needs an image file the page does not have; set one on the widget afterwards' },
  build: (props) => ({
    name: 'avatar',
    tag: 'lv_obj',
    attrs: {
      width: 40, height: 40, style_bg_color: '0x3f51b5', style_border_width: 0,
      style_radius: props['shape'] === 'circular' ? 32767 : props['shape'] === 'rounded' ? 8 : 0,
      style_shadow_width: 0, style_pad_all: 0, ...CENTERED, scrollable: false,
    },
    children: [{ name: 'avatar_initials', tag: 'lv_label', attrs: { text: String(props['initials']), style_text_font: 'montserrat_16', style_text_color: '0xffffff' } }],
  }),
};

/** @type {ComponentBuilder} */
const toggle = {
  name: 'switch',
  label: 'Switch',
  description: 'An on/off switch.',
  props: [
    { name: 'checked', type: 'bool', default: false, label: 'On' },
    { name: 'disabled', type: 'bool', default: false, label: 'Disabled' },
  ],
  build: (props) => ({
    name: 'switch',
    tag: 'lv_switch',
    attrs: {
      width: 44, height: 24,
      ...(props['checked'] === true ? { checked: true } : {}),
      ...(props['disabled'] === true ? { disabled: true } : {}),
      style_bg_opa: 0, style_border_width: 0, style_pad_hor: 0, style_pad_ver: 0, 'style_bg_opa:indicator': 255, 'style_pad_all:knob': 0,
      'style_bg_color:indicator': '0xcbd5e1', 'style_bg_color:knob': '0xffffff',
      ...(props['checked'] === true ? { 'style_bg_color:checked:indicator': '0x2563eb', 'style_bg_color:checked:knob': '0xffffff' } : {}),
    },
  }),
};

/** @type {ComponentBuilder} */
const slider = {
  name: 'slider',
  label: 'Slider',
  description: 'A slider between a lowest and a highest value.',
  props: [
    { name: 'min', type: 'number', default: 0, label: 'Min' },
    { name: 'max', type: 'number', default: 100, label: 'Max' },
    { name: 'value', type: 'number', default: 0, label: 'Value' },
    { name: 'disabled', type: 'bool', default: false, label: 'Disabled' },
  ],
  build: (props) => {
    const min = finite(props['min'], 0);
    const max = finite(props['max'], 100);
    return {
      name: 'slider',
      tag: 'lv_slider',
      attrs: {
        width: 280, height: 6, min_value: min, max_value: max, value: Math.min(max, Math.max(min, finite(props['value'], min))),
        ...(props['disabled'] === true ? { disabled: true } : {}),
        style_bg_color: '0xcbd5e1', style_bg_opa: 255, style_radius: 3, 'style_bg_color:indicator': '0x0d9488', 'style_radius:indicator': 3,
        'style_bg_color:knob': '0x0f766e', 'style_radius:knob': 8, 'style_pad_all:knob': 5,
      },
    };
  },
};

/** @type {ComponentBuilder} */
const textfield = {
  name: 'textfield',
  label: 'Text field',
  description: 'A text box with an optional label above it and a hint below.',
  props: [
    { name: 'label', type: 'string', default: 'Label', label: 'Label', unset: true },
    { name: 'value', type: 'string', default: '', label: 'Value' },
    { name: 'placeholder', type: 'string', default: '', label: 'Placeholder' },
    { name: 'helperText', type: 'string', default: '', label: 'Hint' },
    { name: 'multiline', type: 'bool', default: false, label: 'Several lines' },
    { name: 'password', type: 'bool', default: false, label: 'Password' },
    { name: 'error', type: 'bool', default: false, label: 'Error' },
    { name: 'disabled', type: 'bool', default: false, label: 'Disabled' },
  ],
  build: (props) => {
    const label = String(props['label']);
    const helper = String(props['helperText']);
    const multiline = props['multiline'] === true;
    const error = props['error'] === true;
    const inputHeight = multiline ? 64 : 28;
    /** @type {WidgetSpec[]} */
    const children = [];
    if (label !== '') children.push({ name: 'textfield_label', tag: 'lv_label', attrs: { text: label, style_text_font: 'montserrat_10', style_text_color: '0x475569' } });
    children.push({
      name: 'textfield_input',
      tag: 'lv_textarea',
      attrs: {
        width: 280, height: inputHeight, style_text_font: 'montserrat_12', style_text_color: '0x0f172a', one_line: !multiline,
        ...(String(props['value']) !== '' ? { text: String(props['value']) } : {}),
        ...(String(props['placeholder']) !== '' ? { placeholder_text: String(props['placeholder']) } : {}),
        ...(props['password'] === true ? { password_mode: true } : {}),
        ...(props['disabled'] === true ? { disabled: true } : {}),
        style_bg_color: '0xffffff', style_border_width: 1, style_border_color: error ? '0xdc2626' : '0x94a3b8', style_radius: 4, style_shadow_width: 0,
        style_pad_hor: 8, style_pad_ver: 5,
      },
    });
    if (helper !== '') children.push({ name: 'textfield_help', tag: 'lv_label', attrs: { text: helper, style_text_font: 'montserrat_10', style_text_color: error ? '0xdc2626' : '0x64748b' } });
    const height = inputHeight + (label !== '' ? 14 + 2 : 0) + (helper !== '' ? 14 + 2 : 0);
    return { name: 'textfield', tag: 'lv_obj', attrs: { width: 280, height, ...LAYOUT, flex_flow: 'column', style_pad_row: 2 }, children };
  },
};

/** @type {ComponentBuilder} */
const select = {
  name: 'select',
  label: 'Select',
  description: 'A drop-down list. A placeholder becomes the first option and is the one shown.',
  props: [
    { name: 'selected', type: 'number', default: 0, label: 'Selected', integer: true, min: 0 },
    { name: 'placeholder', type: 'string', default: '', label: 'Placeholder' },
    { name: 'options', type: 'string', default: 'One, Two, Three', label: 'Options (comma-separated)', content: true },
  ],
  build: (props) => {
    const items = itemsOf(props['options']);
    const placeholder = String(props['placeholder']);
    const all = placeholder !== '' ? [placeholder, ...items] : items;
    const selected = placeholder !== '' ? 0 : Math.min(Math.max(0, items.length - 1), finite(props['selected'], 0));
    return {
      name: 'select',
      tag: 'lv_dropdown',
      attrs: {
        width: 200, height: 32, options: all.join('\n'), selected,
        style_bg_color: '0xffffff', style_border_width: 1, style_border_color: '0xced4da', style_radius: 4, style_shadow_width: 0,
        style_pad_left: 10, style_text_font: 'montserrat_12', style_text_color: '0x212529',
      },
    };
  },
};

/** @type {ComponentBuilder} */
const icon = {
  name: 'icon',
  label: 'Icon',
  description: 'A named, fixed-size placeholder box for a glyph the page draws some other way.',
  props: [{ name: 'hint', type: 'string', default: 'icon', label: 'Name' }],
  build: (props) => ({
    name: `icon_${String(props['hint']).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'icon'}`,
    tag: 'lv_obj',
    attrs: { width: 24, height: 24, style_bg_opa: 0, style_border_width: 1, style_border_color: '0x64748b', style_radius: 0, style_shadow_width: 0, style_pad_all: 0, scrollable: false },
  }),
};

/** @type {ComponentBuilder} */
const appbar = {
  name: 'appbar',
  label: 'App bar',
  description: 'A header bar with a title. Any position but static is pinned to the top of the page.',
  props: [
    { name: 'title', type: 'string', default: 'Title', label: 'Title', unset: true },
    { name: 'position', type: 'string', default: 'static', enum: ['fixed', 'sticky', 'static', 'absolute', 'relative'], label: 'Position' },
  ],
  build: (props) => {
    const pinned = props['position'] !== 'static' && props['position'] !== 'relative';
    return {
      name: 'appbar',
      tag: 'lv_obj',
      attrs: {
        ...(pinned ? { x: 0, y: 0, ignore_layout: true, width: 320 } : { width: 280 }), height: 48, style_bg_color: '0x263238', style_border_width: 0, style_radius: 0, style_shadow_width: 0,
        style_pad_left: 12, style_pad_right: 12, style_pad_top: 0, style_pad_bottom: 0, flex_flow: 'row', style_flex_cross_place: 'center', style_flex_track_place: 'center', style_pad_column: 12, scrollable: false,
      },
      children: [{ name: 'appbar_title', tag: 'lv_label', attrs: { flex_grow: 1, text: String(props['title']), style_text_font: 'montserrat_18', style_text_color: '0xeceff1' } }],
    };
  },
};

/** @type {ComponentBuilder} */
const breadcrumbs = {
  name: 'breadcrumbs',
  label: 'Breadcrumbs',
  description: 'A trail of places, the last one in dark text.',
  props: [
    { name: 'separator', type: 'string', default: '/', label: 'Separator' },
    { name: 'items', type: 'string', default: 'Home, Library, Data', label: 'Items (comma-separated)', content: true },
  ],
  build: (props) => {
    const items = itemsOf(props['items']);
    const separator = String(props['separator']);
    /** @type {WidgetSpec[]} */
    const children = [];
    items.forEach((item, position) => {
      const last = position === items.length - 1;
      children.push({ name: 'crumb', tag: 'lv_label', attrs: { text: item, style_text_font: 'montserrat_10', style_text_color: last ? '0x111827' : '0x2563eb' } });
      if (!last && separator !== '') children.push({ name: 'crumb_separator', tag: 'lv_label', attrs: { text: separator, style_text_font: 'montserrat_10', style_text_color: '0x9ca3af' } });
    });
    return { name: 'breadcrumbs', tag: 'lv_obj', attrs: { width: 280, height: 15, ...LAYOUT, flex_flow: 'row', style_flex_cross_place: 'center', style_flex_track_place: 'center', style_pad_column: 6 }, children };
  },
};

/** @type {ComponentBuilder} */
const pagination = {
  name: 'pagination',
  label: 'Pagination',
  description: 'Page buttons with previous and next; the current page is filled.',
  props: [
    { name: 'count', type: 'number', default: 5, label: 'Pages', unset: true, integer: true, min: 1, max: 20 },
    { name: 'current', type: 'number', default: 1, label: 'Current page', unset: true, integer: true, min: 1 },
  ],
  build: (props) => {
    const count = Math.round(finite(props['count'], 5));
    const current = Math.min(count, Math.max(1, Math.round(finite(props['current'], 1))));
    /** @param {string} text @param {boolean} filled @returns {WidgetSpec} */
    const button = (text, filled) => ({
      name: 'page',
      tag: 'lv_obj',
      attrs: {
        width: 32, height: 32, ...(filled ? { style_bg_color: '0x2563eb', style_border_width: 0 } : { style_bg_opa: 0, style_border_width: 1, style_border_color: '0xd1d5db' }),
        style_radius: 6, style_shadow_width: 0, style_pad_all: 0, scrollable: false,
      },
      children: [{ name: 'page_label', tag: 'lv_label', attrs: { align: 'center', text, style_text_font: 'montserrat_12', style_text_color: filled ? '0xffffff' : '0x374151', style_text_align: 'center' } }],
    });
    const pages = Array.from({ length: count }, (_, position) => button(String(position + 1), position + 1 === current));
    return { name: 'pagination', tag: 'lv_obj', attrs: { width: (count + 2) * 36 - 4, height: 32, ...LAYOUT, flex_flow: 'row', style_pad_column: 4 }, children: [button('<', false), ...pages, button('>', false)] };
  },
};

/** @type {ComponentBuilder} */
const stepper = {
  name: 'stepper',
  label: 'Stepper',
  description: 'Numbered steps: the ones before "completed" and the active one are filled.',
  props: [
    { name: 'orientation', type: 'string', default: 'horizontal', enum: ['horizontal', 'vertical'], label: 'Orientation' },
    { name: 'count', type: 'number', default: 3, label: 'Steps', unset: true, integer: true, min: 1, max: 10 },
    { name: 'active', type: 'number', default: 0, label: 'Active step (from 0)', integer: true, min: 0 },
    { name: 'completed', type: 'number', default: 0, label: 'Steps completed', integer: true, min: 0 },
    { name: 'steps', type: 'string', default: 'Cart, Shipping, Payment', label: 'Step names (comma-separated)', content: true },
  ],
  build: (props) => {
    const count = Math.round(finite(props['count'], 3));
    const names = itemsOf(props['steps']);
    const vertical = props['orientation'] === 'vertical';
    const active = Math.round(finite(props['active'], 0));
    const completed = Math.round(finite(props['completed'], 0));
    const steps = Array.from({ length: count }, (_, position) => {
      const done = position < completed || position === active;
      /** @type {WidgetSpec} */
      const dot = {
        name: 'step_dot', tag: 'lv_obj',
        attrs: { width: 24, height: 24, style_bg_color: done ? '0x2563eb' : '0xe5e7eb', style_border_width: 0, style_radius: 12, style_shadow_width: 0, style_pad_all: 0, scrollable: false },
        children: [{ name: 'step_number', tag: 'lv_label', attrs: { align: 'center', text: String(position + 1), style_text_font: 'montserrat_12', style_text_color: done ? '0xffffff' : '0x6b7280', style_text_align: 'center' } }],
      };
      /** @type {WidgetSpec} */
      const caption = { name: 'step_label', tag: 'lv_label', attrs: { text: names[position] ?? `Step ${position + 1}`, style_text_font: 'montserrat_10', style_text_color: '0x6b7280' } };
      return {
        name: 'step', tag: 'lv_obj',
        attrs: vertical
          ? { width: 140, height: 28, ...LAYOUT, flex_flow: 'row', style_flex_cross_place: 'center', style_flex_track_place: 'center', style_pad_column: 8 }
          : { flex_grow: 1, width: 90, height: 40, ...LAYOUT, flex_flow: 'column', style_flex_cross_place: 'center', style_flex_track_place: 'center', style_pad_row: 4 },
        children: [dot, caption],
      };
    });
    return {
      name: 'stepper', tag: 'lv_obj',
      attrs: vertical ? { width: 140, height: count * 28 + (count - 1) * 8, ...LAYOUT, flex_flow: 'column', style_pad_row: 8 } : { width: 280, height: 40, ...LAYOUT, flex_flow: 'row' },
      children: steps,
    };
  },
};

/** The components the editor can build, in palette order. */
export const COMPONENT_BUILDERS = Object.freeze([card, paper, alert, chip, badge, avatar, icon, divider, progress, slider, toggle, textfield, select, appbar, breadcrumbs, pagination, stepper]);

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
      else if (prop.integer === true && !Number.isInteger(value)) errors.push(`${at} must be a whole number, got ${value}`);
      else if (prop.min !== undefined && value < prop.min) errors.push(`${at} must be at least ${prop.min}, got ${value}`);
      else if (prop.max !== undefined && value > prop.max) errors.push(`${at} must be at most ${prop.max}, got ${value}`);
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
