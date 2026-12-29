/** Types for component-builders.mjs: the palette's builders, imported by the editor. */
export type BuilderPropValue = string | number | boolean;
export type Props = Record<string, BuilderPropValue>;
export type Attrs = Record<string, BuilderPropValue>;

export interface BuilderProp {
  name: string;
  type: 'string' | 'bool' | 'number' | 'color';
  default: BuilderPropValue;
  enum?: Array<string | number>;
  /** Shown next to the field. */
  label: string;
  /** True for a prop the registry does not have (text the component's children carry). */
  content?: boolean;
  /** True when the registry's default means "not given"; the builder starts with a useful value instead. */
  unset?: boolean;
  min?: number;
  max?: number;
  integer?: boolean;
}

export interface WidgetSpec {
  name: string;
  tag: string;
  attrs: Attrs;
  children?: WidgetSpec[];
}

export interface ComponentBuilder {
  name: string;
  label: string;
  description: string;
  props: BuilderProp[];
  /** Registry props the builder does not offer, each with the reason. */
  leaves?: Record<string, string>;
  build(props: Props): WidgetSpec;
}

export interface AddOperation {
  op: 'add';
  name: string;
  tag: string;
  parent: string | null;
  index: number;
  attrs: Attrs;
}

export const COMPONENT_BUILDERS: readonly ComponentBuilder[];
export function rootTagOf(builder: ComponentBuilder): string;
export function builderFor(name: string): ComponentBuilder | null;
export function resolveProps(builder: ComponentBuilder, given?: Record<string, unknown>): { ok: true; props: Props } | { ok: false; errors: string[] };
export function componentOperations(
  builder: ComponentBuilder,
  props: Props,
  parent: string | null,
  index: number,
  taken: ReadonlySet<string>,
  parentIsFlex: boolean,
): AddOperation[];
