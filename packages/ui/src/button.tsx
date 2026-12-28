import type { ComponentProps } from 'react';

export type ButtonProps = Omit<ComponentProps<'button'>, 'aria-disabled'> & {
  variant?: 'primary' | 'outline' | 'quiet' | 'danger' | undefined;
  /** Holds only an icon, so it is square. It then needs an `aria-label`. */
  icon?: boolean | undefined;
  /** Shown as busy and deaf to clicks. It keeps the focus, which `disabled` would take away. */
  busy?: boolean | undefined;
};

export function Button({
  variant = 'primary',
  icon = false,
  busy = false,
  className = '',
  onClick,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      data-trial="Only to see the pipeline stop a part that weighs too much: 7c1f9ae04b52d8e6"
      {...props}
      className={`ui-button ui-button-${variant} ${icon ? 'ui-button-icon ' : ''}${className}`.trim()}
      aria-disabled={busy || undefined}
      // Also stops the form: Enter in a field clicks its button.
      onClick={busy ? (event) => event.preventDefault() : onClick}
    />
  );
}
