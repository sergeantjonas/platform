import { type ComponentProps, useSyncExternalStore } from 'react';
import { Choice } from './choice.tsx';
import { Icon } from './icon.tsx';
import { type IconPath, monitorIcon, moonIcon, sunIcon } from './icons.ts';

type Mode = 'system' | 'light' | 'dark';

const option = (value: Mode, word: string, icon: IconPath) => ({
  value,
  title: word,
  text: (
    <>
      <Icon of={icon} />
      <span>{word}</span>
    </>
  ),
});
/**
 * Only the chosen one shows its word, and the others keep it as their name. `ui.css` keeps
 * room for the longest, so "System" stands there too.
 */
const CHOICES = [
  option('system', 'System', monitorIcon),
  option('light', 'Light', sunIcon),
  option('dark', 'Dark', moonIcon),
];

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

export type ModeSwitchProps = Omit<
  ComponentProps<'fieldset'>,
  'children' | 'onChange' | 'onKeyDown' | 'onPointerDown'
>;

/** Lets someone choose light or dark, or follow the system, for every site under `vyoh.gg`. */
export function ModeSwitch({ className = '', ...props }: ModeSwitchProps) {
  // On a server there is no page to read, and `system` stands there until the browser has it.
  const chosen = useSyncExternalStore<Mode>(subscribe, readMode, () => 'system');
  return (
    <Choice
      label="Light or dark"
      options={CHOICES}
      value={chosen}
      onChange={choose}
      {...props}
      className={`ui-mode-switch ui-choice-icons ${className}`.trim()}
    />
  );
}
