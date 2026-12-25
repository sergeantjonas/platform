import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';

const buttonVariants = cva(
  'inline-flex min-h-11 items-center justify-center rounded-md px-4 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-disabled:cursor-default aria-disabled:opacity-60 pointer-fine:min-h-9',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:bg-primary/85',
        outline: 'border border-border bg-card hover:bg-background',
      },
    },
    defaultVariants: { variant: 'primary' },
  },
);

type ButtonProps = Omit<ComponentProps<'button'>, 'disabled'> &
  VariantProps<typeof buttonVariants> & {
    /** Shown as busy and deaf to clicks, but still focusable, so the keyboard keeps its place. */
    busy?: boolean;
  };

export function Button({ className, variant, busy = false, onClick, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={buttonVariants({ variant, className })}
      {...props}
      aria-disabled={busy}
      onClick={busy ? (event) => event.preventDefault() : onClick}
    />
  );
}
