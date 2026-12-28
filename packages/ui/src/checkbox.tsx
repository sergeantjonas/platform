import type { ComponentProps } from 'react';
import { type AroundProps, useAround } from './around.tsx';

export type CheckboxProps = Omit<ComponentProps<'input'>, keyof AroundProps | 'type'> & AroundProps;

/** A yes or a no. A click on its words counts too. */
export function Checkbox(props: CheckboxProps) {
  const { around, label, below, field } = useAround(props);
  return (
    <div {...around}>
      <label className="ui-check">
        <input {...field} type="checkbox" className="ui-checkbox" />
        <span>{label}</span>
      </label>
      {below}
    </div>
  );
}
