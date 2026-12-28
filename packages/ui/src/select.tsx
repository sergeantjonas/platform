import type { ComponentProps } from 'react';
import { type AroundProps, useAround } from './around.tsx';

export type SelectProps = Omit<ComponentProps<'select'>, keyof AroundProps> & AroundProps;

/** Lets someone choose from a list. Its children are the browser's own `<option>`s. */
export function Select(props: SelectProps) {
  const { around, label, below, field } = useAround(props);
  return (
    <div {...around}>
      <label className="ui-field-label" htmlFor={field.id}>
        {label}
      </label>
      <select {...field} className="ui-input ui-select" />
      {below}
    </div>
  );
}
