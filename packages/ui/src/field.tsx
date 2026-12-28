import type { ComponentProps } from 'react';
import { type AroundProps, useAround } from './around.tsx';

export type FieldProps = Omit<ComponentProps<'input'>, keyof AroundProps> & AroundProps;

/** Asks for a line of text, a number or a date, by the `type` of the browser's own `<input>`. */
export function Field(props: FieldProps) {
  const { around, label, below, field } = useAround(props);
  return (
    <div {...around}>
      <label className="ui-field-label" htmlFor={field.id}>
        {label}
      </label>
      <input {...field} className="ui-input" />
      {below}
    </div>
  );
}

export type TextAreaProps = Omit<ComponentProps<'textarea'>, keyof AroundProps> & AroundProps;

/** Asks for more than a line. */
export function TextArea(props: TextAreaProps) {
  const { around, label, below, field } = useAround(props);
  return (
    <div {...around}>
      <label className="ui-field-label" htmlFor={field.id}>
        {label}
      </label>
      <textarea {...field} className="ui-input" />
      {below}
    </div>
  );
}
