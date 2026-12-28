import {
  type ComponentProps,
  type ReactNode,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
} from 'react';

export type DialogProps = Omit<ComponentProps<'dialog'>, 'open' | 'onClose' | 'title'> & {
  /** Its name, which stands above the rest. */
  title: ReactNode;
  open: boolean;
  /** Someone closed it, with Escape or with a form that has `method="dialog"`. Set `open` to false. */
  onClose: () => void;
};

/**
 * Asks something above the page, which waits until it is closed. The browser keeps the
 * focus inside and gives it back. What is in it is only there while it is open.
 */
export function Dialog({ title, open, onClose, className = '', children, ...props }: DialogProps) {
  const id = useId();
  return (
    <dialog aria-labelledby={id} {...props} className={`ui-dialog ${className}`.trim()}>
      {open && (
        <>
          <Title id={id} onClose={onClose}>
            {title}
          </Title>
          {children}
        </>
      )}
    </dialog>
  );
}

/**
 * Also opens the dialog around it, and closes it when it goes. It comes first in there, so
 * the dialog is open before a field further on asks for the focus with `autoFocus`.
 */
function Title({
  id,
  onClose,
  children,
}: { id: string } & Pick<DialogProps, 'onClose' | 'children'>) {
  const title = useRef<HTMLHeadingElement>(null);
  const focused = useRef<Element>(null);
  const tell = useEffectEvent(onClose);
  useLayoutEffect(() => {
    const dialog = title.current?.closest('dialog');
    if (!dialog) return;
    const closed = () => {
      // The event comes a moment later, and by then the dialog can be open again.
      if (!dialog.open) tell();
    };
    dialog.addEventListener('close', closed);
    dialog.showModal();
    // React's strict mode closes it and opens it again, and `autoFocus` works only once.
    if (focused.current instanceof HTMLElement) focused.current.focus();
    return () => {
      dialog.removeEventListener('close', closed);
      focused.current = document.activeElement;
      // Before what is in it goes, because the browser gives the focus back only here.
      dialog.close();
    };
  }, []);
  return (
    <h2 ref={title} id={id} className="ui-dialog-title">
      {children}
    </h2>
  );
}
