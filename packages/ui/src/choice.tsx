import { type ComponentProps, useId } from 'react';

export type ChoiceProps<Value extends string> = Omit<
  ComponentProps<'fieldset'>,
  'children' | 'onChange'
> & {
  /** What the choice is about, for a screen reader. */
  label: string;
  /** Two to four, with a word or two each. For more there is `Select`. */
  options: readonly { value: Value; text: string }[];
  value: Value;
  onChange: (value: Value) => void;
};

/** One out of a few that all stay in view. */
export function Choice<Value extends string>({
  label,
  options,
  value: chosen,
  onChange,
  className = '',
  ...props
}: ChoiceProps<Value>) {
  const name = useId();
  return (
    <fieldset aria-label={label} {...props} className={`ui-choice ${className}`.trim()}>
      {options.map(({ value, text }) => (
        <label key={value}>
          <input
            type="radio"
            name={name}
            checked={value === chosen}
            onChange={() => onChange(value)}
          />
          <span>{text}</span>
        </label>
      ))}
    </fieldset>
  );
}
