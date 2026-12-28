import type { ComponentProps, ReactNode } from 'react';

export type DisclosureProps = ComponentProps<'details'> & {
  /** What is always there. A click on it, Enter or the space bar opens the rest. */
  summary: ReactNode;
};

/** A row that opens. `open` is how it starts: from then on the browser keeps it. */
export function Disclosure({ summary, className = '', children, ...props }: DisclosureProps) {
  return (
    <details {...props} className={`ui-disclosure ${className}`.trim()}>
      <summary>{summary}</summary>
      <div className="ui-disclosure-body">{children}</div>
    </details>
  );
}
