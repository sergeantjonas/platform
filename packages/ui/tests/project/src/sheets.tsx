// One sheet for each part, with all its states, in light and in dark. The pipeline takes
// pictures of them. `/?sheets` in the small project shows them.

import { Button, type ButtonProps } from '@vyoh/ui/button';
import { Disclosure } from '@vyoh/ui/disclosure';
import { ModeSwitch } from '@vyoh/ui/mode-switch';
import type { ReactNode } from 'react';

const VARIANTS = ['primary', 'outline', 'quiet', 'danger'] as const;
const STATES = ['hover', 'active', 'focus-visible'] as const;

/** Holds what is in it in a state, once `pictures.spec.ts` has prepared the styles for that. */
function In(props: { state: (typeof STATES)[number]; of: string; children: ReactNode }) {
  const hold = (box: HTMLDivElement | null) => {
    for (const part of box?.querySelectorAll(props.of) ?? []) part.classList.add(props.state);
  };
  return <div ref={hold}>{props.children}</div>;
}

function Sheet({ part, children }: { part: string; children: ReactNode }) {
  return (
    <section aria-label={part} className="grid w-240 grid-cols-2">
      {['light', 'dark'].map((mode) => (
        <div
          key={mode}
          data-mode={mode}
          className="grid content-start gap-4 bg-background p-4 text-foreground"
        >
          {children}
        </div>
      ))}
    </section>
  );
}

function ButtonInEachState(props: ButtonProps) {
  return (
    <div className="flex flex-wrap gap-3">
      <Button {...props} />
      {STATES.map((state) => (
        <In key={state} state={state} of="button">
          <Button {...props} />
        </In>
      ))}
      <Button {...props} busy />
    </div>
  );
}

export function Sheets() {
  return (
    <main className="grid justify-items-start gap-8">
      <Sheet part="button">
        {VARIANTS.map((variant) => (
          <ButtonInEachState key={variant} variant={variant}>
            Save
          </ButtonInEachState>
        ))}
        <ButtonInEachState variant="outline" icon aria-label="Close">
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="m4 4 8 8m0-8-8 8" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </ButtonInEachState>
        <div className="flex flex-wrap gap-3">
          <a className="ui-button ui-button-outline" href="#hello">
            Open hello
          </a>
          <Button disabled>Disabled</Button>
        </div>
      </Sheet>

      <Sheet part="field">
        <label className="ui-field">
          <span className="ui-field-label">Name</span>
          <input className="ui-input" defaultValue="hello" />
        </label>
        <label className="ui-field">
          <span className="ui-field-label">Address</span>
          <In state="focus-visible" of="input">
            <input className="ui-input" placeholder="notes.vyoh.gg" />
          </In>
          <span className="ui-hint">Only small letters, figures and dashes.</span>
        </label>
        <label className="ui-field">
          <span className="ui-field-label">With an error</span>
          <input className="ui-input" defaultValue="Notes!" aria-invalid="true" />
          <span className="ui-error">This name has a capital and a sign.</span>
        </label>
        <label className="ui-field">
          <span className="ui-field-label">Made on</span>
          <input className="ui-input" defaultValue="2026-12-27" disabled />
        </label>
        <label className="ui-field">
          <span className="ui-field-label">One sentence about it</span>
          <textarea className="ui-input" rows={2} defaultValue="Keeps what I want to remember." />
        </label>
      </Sheet>

      <Sheet part="disclosure">
        <div className="divide-y overflow-hidden rounded-lg border bg-card">
          <Disclosure summary="Closed">Nobody sees this.</Disclosure>
          <Disclosure summary="Open" open>
            What is in the row.
          </Disclosure>
          <In state="hover" of="summary">
            <Disclosure summary="Under the pointer">Nobody sees this.</Disclosure>
          </In>
          <In state="focus-visible" of="summary">
            <Disclosure summary="With the focus">Nobody sees this.</Disclosure>
          </In>
        </div>
      </Sheet>

      <Sheet part="mode-switch">
        <div>
          <ModeSwitch />
        </div>
        <In state="hover" of="input">
          <ModeSwitch aria-label="Under the pointer" />
        </In>
        <In state="focus-visible" of="input:checked">
          <ModeSwitch aria-label="With the focus" />
        </In>
      </Sheet>
    </main>
  );
}
