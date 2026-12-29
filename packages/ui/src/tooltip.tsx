import {
  type AriaAttributes,
  type DOMAttributes,
  type ReactNode,
  useEffect,
  useId,
  useRef,
} from 'react';
import { keepBeside } from './beside.ts';

/** What the button needs from its tooltip. */
export type WithTooltip = Pick<AriaAttributes, 'aria-describedby' | 'aria-labelledby'> &
  Pick<
    DOMAttributes<HTMLElement>,
    'onPointerEnter' | 'onPointerLeave' | 'onPointerDown' | 'onFocus' | 'onBlur'
  >;

/** Hides the one that shows, on the whole page: the keyboard and the mouse can each open one. */
let hideShown: (() => void) | undefined;

export type TooltipProps = {
  text: ReactNode;
  /** The text is the name of the button, which has only an icon. Otherwise it says more about it. */
  isName?: boolean | undefined;
  /** Draws the button, with these props on it. */
  children: (props: WithTooltip) => ReactNode;
};

/**
 * Says a few words about a button to who points at it or gets there with the keyboard. A
 * finger does not get to see it, so what matters has to stand on the page too.
 */
export function Tooltip({ text, isName = false, children }: TooltipProps) {
  const id = useId();
  const layer = useRef<HTMLSpanElement>(null);
  const timer = useRef<number>(undefined);
  const open = useRef<AbortController>(undefined);
  const from = useRef<Element>(undefined);

  const hide = () => {
    clearTimeout(timer.current);
    open.current?.abort();
    layer.current?.hidePopover();
  };
  const show = (button: Element) => {
    clearTimeout(timer.current);
    const element = layer.current;
    if (!element || !button.isConnected || element.matches(':popover-open')) return;
    hideShown?.();
    hideShown = hide;
    from.current = button;
    element.showPopover();
    open.current = new AbortController();
    const { signal } = open.current;
    keepBeside(element, button, signal);
    const pressed = (event: KeyboardEvent) => {
      if (!['Escape', 'Enter', ' '].includes(event.key) || event.isComposing) return;
      // Only the tooltip goes, and not the dialog that it is in.
      if (event.key === 'Escape') event.preventDefault();
      hide();
    };
    addEventListener('keydown', pressed, { signal, capture: true });
  };
  const later = (wait: number, then: () => void) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(then, wait);
  };
  // Not at once, so that the pointer can go to the text itself. And not while the keyboard
  // is on the button.
  const hideSoon = () => later(150, () => from.current?.matches(':focus-visible') || hide());

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      open.current?.abort();
    },
    [],
  );
  return (
    <>
      {children({
        [isName ? 'aria-labelledby' : 'aria-describedby']: id,
        onPointerEnter: ({ pointerType, currentTarget }) => {
          if (pointerType !== 'touch') later(500, () => show(currentTarget));
        },
        onPointerLeave: hideSoon,
        // It is in the way of what a click opens.
        onPointerDown: hide,
        // Not after a click, only for who came with the keyboard.
        onFocus: ({ currentTarget }) => {
          if (currentTarget.matches(':focus-visible')) show(currentTarget);
        },
        onBlur: hide,
      })}
      {/* No `div`, because a button can stand in a line of text. */}
      <span
        ref={layer}
        id={id}
        role="tooltip"
        popover="manual"
        className="ui-tooltip"
        onPointerEnter={() => clearTimeout(timer.current)}
        onPointerLeave={hideSoon}
      >
        {text}
      </span>
    </>
  );
}
