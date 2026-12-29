import type { ComponentProps } from 'react';
import type { IconPath } from './icons.ts';

export type IconProps = Omit<ComponentProps<'svg'>, 'aria-hidden' | 'children' | 'viewBox'> & {
  of: IconPath;
};

/** A screen reader never hears of it: the word beside it, or the name of its button, says it. */
export function Icon({ of, className = '', ...props }: IconProps) {
  return (
    <svg
      {...props}
      className={`ui-icon ${className}`.trim()}
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path d={of} />
    </svg>
  );
}
