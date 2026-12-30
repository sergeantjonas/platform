import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Icon } from './icon.tsx';
import { xIcon } from './icons.ts';

export type MessageAction = {
  /** What stands on the button, such as "Undo". */
  label: string;
  onClick: () => void;
  /** Called when the message is gone: closed, used, or pushed out by newer ones. */
  onGone?: () => void;
};
type Message = { id: number; text: string; action: MessageAction | undefined };

/** More of them would fill the screen of a phone. */
const MOST = 3;
const NONE: Message[] = [];
/** How long nothing is said before a message, in milliseconds. */
const SILENCE = 200;

let messages = NONE;
let newest = 0;
/** Each `Messages` on the page. The last one shows them. */
let places: string[] = [];
/** The last message that was read out, and by which of them. */
let read = { id: 0, place: '' };
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}
function listen(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function drop(id: number): void {
  keep(messages.filter((message) => message.id !== id));
}
function keep(next: Message[]): void {
  const gone = messages.filter((message) => !next.includes(message));
  messages = next;
  changed();
  for (const { action } of gone) action?.onGone?.();
}

/**
 * Says something in a corner of the page. It goes by itself after a while, and stays until
 * someone closes it when there is something to do.
 */
export function tell(text: string, action?: MessageAction): void {
  const before = messages.slice(1 - MOST);
  // One with something to do goes last, because it cannot be done any more after that.
  const least = messages.length < MOST ? -1 : messages.findIndex(({ action }) => !action);
  const kept = least < 0 ? before : messages.filter((_, i) => i !== least);
  keep([...kept, { id: ++newest, text, action }]);
}

export type MessagesProps = {
  /** The name of the button that closes a message, for a screen reader. */
  close: string;
};

/**
 * Where the messages of `tell()` appear. It stands once on the page, and once in each
 * dialog that can say something, because all that is outside an open dialog is dead.
 */
export function Messages({ close }: MessagesProps) {
  const here = useId();
  const list = useRef<HTMLOListElement>(null);
  const all = useSyncExternalStore(
    listen,
    () => messages,
    () => NONE,
  );
  const isLast = useSyncExternalStore(
    listen,
    () => places.at(-1) === here,
    () => false,
  );
  const shown = isLast ? all : NONE;
  const isShowing = shown.length > 0;
  /** Where the focus was before it came here. */
  const before = useRef<EventTarget>(null);

  useEffect(() => {
    // On a page that starts with an open dialog, the one of the page comes later.
    places = list.current?.closest('dialog') ? [...places, here] : [here, ...places];
    changed();
    return () => {
      places = places.filter((place) => place !== here);
      changed();
    };
  }, [here]);

  useEffect(() => {
    const element = list.current;
    if (!element || !isShowing) return;
    element.showPopover();
    const stop = avoidKeyboard(element);
    return () => {
      stop();
      element.hidePopover();
    };
  }, [isShowing]);

  const leave = (id: number) => {
    if (list.current?.contains(document.activeElement) && before.current instanceof HTMLElement) {
      before.current.focus({ preventScroll: true });
    }
    drop(id);
  };
  // One that was read out stays where that was. In another place it would be read again,
  // each time that a dialog opens or closes.
  const last = all.find(({ id }) => id === newest);
  const says = last?.id === read.id ? read.place === here : isLast;
  const saying = says ? last?.id : undefined;
  const letters = last?.text.length ?? 0;
  const [said, setSaid] = useState<number>();
  useEffect(() => {
    if (!saying) {
      setSaid(undefined);
      return;
    }
    const silence = setTimeout(() => setSaid(saying), SILENCE);
    // Not at once: a dialog that closes in the meantime can cut it off.
    const reading = setTimeout(
      () => {
        read = { id: saying, place: here };
      },
      SILENCE + Math.max(1000, letters * 70),
    );
    return () => {
      clearTimeout(silence);
      clearTimeout(reading);
    };
  }, [saying, letters, here]);
  return (
    <>
      {/* Always there, because a screen reader only hears of a change in what it knows. */}
      <div role="status" className="ui-only-read">
        {/* Empty for a moment before each, or VoiceOver does not read the same words twice. */}
        {saying && saying === said && <span>{last?.text}</span>}
      </div>
      <ol
        ref={list}
        popover="manual"
        className="ui-messages"
        onFocus={({ relatedTarget, currentTarget }) => {
          if (!currentTarget.contains(relatedTarget)) before.current = relatedTarget;
        }}
      >
        {shown.map((message) => (
          <Item key={message.id} {...message} close={close} leave={leave} />
        ))}
      </ol>
    </>
  );
}

type ItemProps = Message & MessagesProps & { leave: (id: number) => void };

function Item({ id, text, action, close, leave }: ItemProps) {
  const item = useRef<HTMLLIElement>(null);
  const stays = Boolean(action);
  useEffect(() => {
    if (stays) return;
    // In seconds: 8, and more for more words than someone reads in that time.
    let left = Math.max(8, text.length / 10);
    const timer = setInterval(() => {
      const isHeld = item.current?.parentElement?.matches(':hover, :focus-within');
      // Nobody reads it in a tab that is not in front.
      if (document.hidden || isHeld) left = Math.max(left, 4);
      else if (--left <= 0) drop(id);
    }, 1000);
    return () => clearInterval(timer);
  }, [id, text, stays]);
  return (
    <li ref={item} className="ui-message">
      <span>{text}</span>
      {action && (
        <button
          type="button"
          className="ui-button ui-button-outline"
          onClick={() => {
            leave(id);
            action.onClick();
          }}
        >
          {action.label}
        </button>
      )}
      <button
        type="button"
        className="ui-button ui-button-quiet ui-button-icon"
        aria-label={close}
        onClick={() => leave(id)}
      >
        <Icon of={xIcon} />
      </button>
    </li>
  );
}

/**
 * The keyboard of a phone lies over the bottom of the page. Meanwhile the messages stand at
 * the top of what is left, because right above it they would cover the field.
 */
function avoidKeyboard(list: HTMLElement): () => void {
  const view = window.visualViewport;
  if (!view) return () => {};
  const move = () => {
    const covered = document.documentElement.clientHeight - view.height;
    list.style.inset = covered > 150 ? `${view.offsetTop}px 0 auto` : '';
  };
  move();
  view.addEventListener('resize', move);
  view.addEventListener('scroll', move);
  return () => {
    view.removeEventListener('resize', move);
    view.removeEventListener('scroll', move);
  };
}
