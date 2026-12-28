import { type ComponentProps, type ReactNode, useEffect, useId } from 'react';
import { keepBeside } from './beside.ts';
import { OPEN } from './open.ts';

export type PopoverProps = Omit<ComponentProps<'div'>, 'popover'> & {
  /** Draws the button that opens it, with these props on it. */
  button: (props: { popoverTarget: string }) => ReactNode;
};

/**
 * Shows more beside a button, above the page. The browser opens it, closes it at Escape and
 * at a click beside it, and gives the focus back to who came with the keyboard.
 */
export function Popover({ button, id: given, className = '', ...props }: PopoverProps) {
  const own = useId();
  const id = given ?? own;
  useEffect(() => {
    const layer = document.getElementById(id);
    if (!layer) return;
    let open: AbortController | undefined;
    const start = () => {
      const button = document.querySelector(`[popovertarget="${CSS.escape(id)}"]`);
      if (!button) return;
      open = new AbortController();
      const { signal } = open;
      closeAtTap(layer, button, signal);
      closeAtEscape(layer, signal);
      // It has no size yet, and has one before the browser draws it.
      requestAnimationFrame(() => keepBeside(layer, button, signal));
    };
    const toggles = ({ newState, defaultPrevented }: ToggleEvent) => {
      open?.abort();
      // The app can keep it closed, in `onBeforeToggle`.
      if (newState === 'open' && !defaultPrevented) start();
    };
    layer.addEventListener('beforetoggle', toggles);
    // Someone can open it before React has taken over a page of the server.
    if (layer.matches(':popover-open')) start();
    return () => {
      open?.abort();
      layer.removeEventListener('beforetoggle', toggles);
    };
  }, [id]);
  return (
    <>
      {button({ popoverTarget: id })}
      <div {...props} id={id} popover="auto" className={`ui-popover ${className}`.trim()} />
    </>
  );
}

/** Safari on an iPhone does this itself only from 18.3 on. */
function closeAtTap(layer: HTMLElement, button: Element, signal: AbortSignal): void {
  const isBeside = ({ target }: Event) =>
    target instanceof Node && !layer.contains(target) && !button.contains(target);
  let began = false;
  // Both ends, because someone can scroll the page or select text from inside to outside.
  addEventListener('pointerdown', (event) => (began = isBeside(event)), { signal, capture: true });
  addEventListener('pointerup', (event) => began && isBeside(event) && layer.hidePopover(), {
    signal,
    capture: true,
  });
}

/** Chrome 123 and Safari 18.0 close the dialog that it is in too, with what is typed there. */
function closeAtEscape(layer: HTMLElement, signal: AbortSignal): void {
  const pressed = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    if (layer.querySelector(OPEN)) return;
    event.preventDefault();
    layer.hidePopover();
  };
  addEventListener('keydown', pressed, { signal });
}
