import { type ComponentProps, useId, useSyncExternalStore } from 'react';

const CHOICES = [
  { mode: 'system', word: 'System' },
  { mode: 'light', word: 'Light' },
  { mode: 'dark', word: 'Dark' },
] as const;
type Mode = (typeof CHOICES)[number]['mode'];

/** Tells every switch on the page, so they always say the same. */
const CHOSEN = 'vyoh-mode';

/** The page itself holds the choice, because mode.js sets it there before React starts. */
const readMode = () => (document.documentElement.dataset.mode ?? 'system') as Mode;

function subscribe(changed: () => void): () => void {
  window.addEventListener(CHOSEN, changed);
  return () => window.removeEventListener(CHOSEN, changed);
}

function choose(mode: Mode): void {
  const { dataset } = document.documentElement;
  if (mode === 'system') delete dataset.mode;
  else dataset.mode = mode;

  // The same cookie as in mode.js: with another domain it would be a second one.
  const everySite = /(^|\.)vyoh\.gg$/.test(location.hostname) ? '; domain=vyoh.gg' : '';
  const onlyHttps = location.protocol === 'https:' ? '; secure' : '';
  const age = mode === 'system' ? 0 : 31536000;
  // biome-ignore lint/suspicious/noDocumentCookie: mode.js writes it in the same way.
  document.cookie = `vyoh-mode=${mode}; path=/; max-age=${age}; samesite=lax${everySite}${onlyHttps}`;
  window.dispatchEvent(new Event(CHOSEN));
}

export type ModeSwitchProps = Omit<ComponentProps<'fieldset'>, 'children'>;

/** Lets someone choose light or dark, or follow the system, for every site under `vyoh.gg`. */
export function ModeSwitch({ className = '', ...props }: ModeSwitchProps) {
  // On a server there is no page to read, and `system` stands there until the browser has it.
  const chosen = useSyncExternalStore(subscribe, readMode, () => 'system');
  const name = useId();
  return (
    <fieldset
      aria-label="Light or dark"
      {...props}
      className={`ui-mode-switch ${className}`.trim()}
    >
      {CHOICES.map(({ mode, word }) => (
        <label key={mode}>
          <input type="radio" name={name} checked={mode === chosen} onChange={() => choose(mode)} />
          <span>{word}</span>
        </label>
      ))}
    </fieldset>
  );
}
