import { Component, type ComponentProps, type ReactNode, type RefObject, useRef } from 'react';
import { type AroundProps, useAround } from './around.tsx';

export type SelectProps = Omit<ComponentProps<'select'>, keyof AroundProps> & AroundProps;

/**
 * Lets someone choose from a list. Its children are the browser's own `<option>`s. When the
 * chosen one goes, it stays in the list until someone chooses another one.
 */
export function Select({ children, ...props }: SelectProps) {
  const { around, label, below, field } = useAround(props);
  const place = useRef<HTMLDivElement>(null);
  return (
    <div {...around} ref={place}>
      <label className="ui-field-label" htmlFor={field.id}>
        {label}
      </label>
      <select {...field} className="ui-input ui-select">
        <Options place={place} value={field.value}>
          {children}
        </Options>
      </select>
      {below}
    </div>
  );
}

type Chosen = { value: string; text: string };
type Before = Chosen & { option: HTMLOptionElement };
type OptionsProps = {
  place: RefObject<HTMLDivElement | null>;
  /** Of the list, when the page holds it. */
  value: SelectProps['value'];
  children: ReactNode;
};

const choose = (option: HTMLOptionElement | null) => {
  if (option) option.selected = true;
};

/**
 * Without this the browser takes the first option when the chosen one goes, and tells nobody.
 * A class, because no hook sees the list before React changes it.
 */
class Options extends Component<OptionsProps, { kept?: Chosen | undefined }> {
  override state: { kept?: Chosen | undefined } = {};

  list() {
    return this.props.place.current?.querySelector('select');
  }

  override getSnapshotBeforeUpdate(): Before | null {
    const list = this.list();
    const option = list?.multiple ? undefined : list?.selectedOptions[0];
    // Nobody chose one that is disabled, such as "Loading…".
    if (!option || option.disabled) return null;
    return { option, value: option.value, text: option.text };
  }

  override componentDidUpdate(_props: unknown, _state: unknown, before: Before | null) {
    const list = this.list();
    if (!list || !before) return;
    const { option, value, text } = before;
    const { kept } = this.state;
    // With an index as its key, the same element can be another option now.
    const isGone = !option.isConnected || option.value !== value;
    if (!isGone && !kept) return;
    const all = [...list.options];
    if (isGone && String(this.props.value ?? value) === value) {
      const same = all.find((one) => one.value === value);
      if (same) choose(same);
      else this.setState({ kept: { value, text } });
    } else if (kept) {
      const same = all.filter((one) => one.value === kept.value);
      // It came back, before the one that is kept here, or someone chose another one.
      if (same.length > 1 && list.value === kept.value) choose(same[0] ?? null);
      if (same.length > 1 || list.value !== kept.value) this.setState({ kept: undefined });
    }
  }

  override render() {
    const { kept } = this.state;
    return (
      <>
        {this.props.children}
        {kept && (
          <option key={kept.value} value={kept.value} ref={choose}>
            {kept.text}
          </option>
        )}
      </>
    );
  }
}
