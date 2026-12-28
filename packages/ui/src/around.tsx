import { type CSSProperties, type ReactNode, useId } from 'react';

/** What stands around every field, with the words of the app. */
export type AroundProps = {
  /** The name of the field. */
  label: ReactNode;
  /** Help that is always there. */
  hint?: ReactNode;
  /** What is wrong with it. The field then has the edge of an error. */
  error?: ReactNode;
  /** For the field with all that stands around it, as are `style` and `hidden`. */
  className?: string | undefined;
};

type Given = AroundProps & {
  id?: string | undefined;
  style?: CSSProperties | undefined;
  hidden?: boolean | undefined;
  'aria-describedby'?: string | undefined;
};

/**
 * Ties the name, the help and the error to a field, so that a screen reader reads all
 * three when it gets there. What is left of the props is for the field itself.
 */
export function useAround<Props extends Given>({
  label,
  hint,
  error,
  className = '',
  style,
  hidden,
  id: given,
  'aria-describedby': describedBy,
  ...props
}: Props) {
  const own = useId();
  const id = given ?? own;
  const hintId = hint ? `${id}-hint` : '';
  const errorId = error ? `${id}-error` : '';
  return {
    around: { className: `ui-field ${className}`.trim(), style, hidden },
    label,
    below: (
      <>
        {hint && (
          <p className="ui-hint" id={hintId}>
            {hint}
          </p>
        )}
        {error && (
          <p className="ui-error" id={errorId}>
            {error}
          </p>
        )}
      </>
    ),
    field: {
      'aria-invalid': error ? true : undefined,
      ...props,
      id,
      'aria-describedby': [describedBy, hintId, errorId].filter(Boolean).join(' ') || undefined,
    },
  };
}
