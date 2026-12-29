import { type ComponentProps, type ReactNode, useId } from 'react';

export type ChoiceProps<Value extends string> = Omit<
  ComponentProps<'fieldset'>,
  'children' | 'onChange' | 'onKeyDown' | 'onPointerDown'
> & {
  /** What the choice is about, for a screen reader. */
  label: string;
  /** Two to four, with a word or two each. For more there is `Select`. */
  options: readonly {
    value: Value;
    /** With an icon in the place of a word, the word has to be in it too: it is the name. */
    text: ReactNode;
    /** For the mouse, where not all of the text shows. */
    title?: string | undefined;
  }[];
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
    <fieldset
      aria-label={label}
      {...props}
      className={`ui-choice ${className}`.trim()}
      // For the focus ring: Safari does not say `:focus-visible` after an arrow key here.
      onKeyDown={({ currentTarget }) => {
        currentTarget.dataset.keys = '';
      }}
      onPointerDown={({ currentTarget }) => {
        delete currentTarget.dataset.keys;
      }}
    >
      {options.map(({ value, text, title }) => (
        <label key={value} title={title}>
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
