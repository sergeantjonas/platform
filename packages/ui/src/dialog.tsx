import {
  type ComponentProps,
  type KeyboardEvent,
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
  const { onCancel, onKeyDown } = props;
  return (
    <dialog
      aria-labelledby={id}
      {...props}
      className={`ui-dialog ${className}`.trim()}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (onCancel && event.key === 'Escape') askToClose(event);
      }}
    >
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

/** A list or a popover that is open in a dialog, which Escape closes first. */
const OPEN = ':is(select:open, [popover]:not([popover="manual"]):popover-open)';

/**
 * The browser asks `onCancel` only a few times, and then closes the dialog at the next
 * Escape whatever the app says. Asked from here, it always listens.
 */
function askToClose(event: KeyboardEvent<HTMLDialogElement>): void {
  const { currentTarget: dialog, target, nativeEvent } = event;
  if (event.defaultPrevented || nativeEvent.isComposing || !dialog.requestClose) return;
  // Another dialog of the app can stand in this one.
  if ((target as Element).closest('dialog') !== dialog || dialog.querySelector(OPEN)) return;
  event.preventDefault();
  dialog.requestClose();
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
