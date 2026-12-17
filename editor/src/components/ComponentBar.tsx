import { useState } from 'react';
import { COMPONENT_BUILDERS, builderFor, resolveProps, type BuilderProp, type BuilderPropValue, type Props } from '../../../src/component-builders.mjs';

interface ComponentBarProps {
  /** Where the next component will go, in words (it follows the selection), or null when it cannot be added. */
  placement: string | null;
  /** Add a component with these props, already checked. Returns why it could not be added, or null. */
  onAdd: (name: string, props: Props) => string | null;
}

const FIELD = 'w-full rounded border border-slate-300 bg-white px-1.5 py-0.5 text-xs dark:border-slate-600 dark:bg-slate-900';

/** The props a form holds, as typed in: a number field keeps its text until the component is added. */
type Draft = Record<string, BuilderPropValue>;

const defaultsOf = (props: readonly BuilderProp[]): Draft => Object.fromEntries(props.map((prop) => [prop.name, prop.default]));

/** Pick a component, set its props, add it: the palette for what has more than one widget in it. */
export function ComponentBar({ placement, onAdd }: ComponentBarProps) {
  const [name, setName] = useState<string>(COMPONENT_BUILDERS[0]?.name ?? '');
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const builder = builderFor(name);
  if (builder === null) return null;
  const draft: Draft = { ...defaultsOf(builder.props), ...(drafts[name] ?? {}) };
  const set = (prop: string, value: BuilderPropValue): void => {
    setProblem(null);
    setDrafts((current) => ({ ...current, [name]: { ...defaultsOf(builder.props), ...(current[name] ?? {}), [prop]: value } }));
  };

  const add = (): void => {
    const checked = resolveProps(builder, draft);
    if (!checked.ok) {
      setProblem(checked.errors.join('; '));
      return;
    }
    setProblem(onAdd(builder.name, checked.props));
  };

  return (
    <details className="border-b border-slate-200 p-2 dark:border-slate-700" data-testid="component-bar">
      <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-slate-500">Components</summary>
      <div className="mt-2 flex flex-col gap-1.5" role="group" aria-label="Add a component">
        <label className="flex items-center gap-2 text-xs">
          <span className="w-20 shrink-0 text-slate-500">Component</span>
          <select
            className={FIELD}
            value={name}
            data-testid="component-kind"
            onChange={(event) => {
              setProblem(null);
              setName(event.target.value);
            }}
          >
            {COMPONENT_BUILDERS.map((entry) => (
              <option key={entry.name} value={entry.name}>
                {entry.label}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-slate-500 dark:text-slate-400">{builder.description}</p>
        {builder.props.map((prop) => {
          const id = `component-prop-${builder.name}-${prop.name}`;
          const value = draft[prop.name];
          return (
            <label key={prop.name} className="flex items-center gap-2 text-xs">
              <span className="w-20 shrink-0 text-slate-500">{prop.label}</span>
              {prop.enum !== undefined ? (
                <select className={FIELD} id={id} data-testid={id} value={String(value)} onChange={(event) => set(prop.name, event.target.value)}>
                  {prop.enum.map((choice) => (
                    <option key={String(choice)} value={String(choice)}>
                      {String(choice)}
                    </option>
                  ))}
                </select>
              ) : prop.type === 'bool' ? (
                <input type="checkbox" id={id} data-testid={id} checked={value === true} onChange={(event) => set(prop.name, event.target.checked)} />
              ) : prop.type === 'number' ? (
                <input
                  type="number"
                  className={FIELD}
                  id={id}
                  data-testid={id}
                  value={typeof value === 'number' && Number.isFinite(value) ? value : ''}
                  onChange={(event) => set(prop.name, event.target.value === '' ? Number.NaN : Number(event.target.value))}
                />
              ) : (
                <input type="text" className={FIELD} id={id} data-testid={id} value={String(value)} onChange={(event) => set(prop.name, event.target.value)} />
              )}
            </label>
          );
        })}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={placement === null}
            data-testid="add-component"
            title={placement === null ? 'There is nowhere to add a component here: its parent has no name' : `Add a ${builder.label.toLowerCase()} ${placement}`}
            className="rounded border border-slate-300 px-2 py-0.5 text-xs hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-600 dark:hover:bg-slate-800"
            onClick={add}
          >
            Add {builder.label.toLowerCase()}
          </button>
          <span className="text-xs text-slate-500 dark:text-slate-400" data-testid="component-placement">
            {placement ?? 'Select a widget with a name, or the page.'}
          </span>
        </div>
        {problem !== null && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400" data-testid="component-problem">
            {problem}
          </p>
        )}
      </div>
    </details>
  );
}
