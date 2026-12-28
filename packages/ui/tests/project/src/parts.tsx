// Every part once, for `server.spec.ts`: the server draws it, and a browser takes it over.

import { Button } from '@vyoh/ui/button';
import { Checkbox } from '@vyoh/ui/checkbox';
import { Dialog } from '@vyoh/ui/dialog';
import { Disclosure } from '@vyoh/ui/disclosure';
import { Field, TextArea } from '@vyoh/ui/field';
import { Messages, tell } from '@vyoh/ui/message';
import { ModeSwitch } from '@vyoh/ui/mode-switch';
import { Popover } from '@vyoh/ui/popover';
import { Select } from '@vyoh/ui/select';
import { Tooltip } from '@vyoh/ui/tooltip';
import { type ReactNode, useEffect, useState } from 'react';
import { Editor } from './form.tsx';

const isServer = typeof window === 'undefined';

function OpenDialog() {
  const [open, setOpen] = useState(true);
  const [closed, setClosed] = useState(0);
  const close = () => {
    setClosed(closed + 1);
    setOpen(false);
  };
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open it again</Button>
      <output>Closed {closed} times</output>
      <Dialog
        title="New page"
        open={open}
        onClose={close}
        onCancel={(event) => {
          if (location.hash === '#stay') event.preventDefault();
        }}
      >
        <Field label="First" />
        <Field label="Second" autoFocus />
      </Dialog>
    </>
  );
}

export const parts: Record<string, ReactNode> = {
  button: <Button busy>Save</Button>,
  checkbox: <Checkbox label="Keep a copy" hint="Every night." error="Tick this." defaultChecked />,
  dialog: <OpenDialog />,
  disclosure: (
    <Disclosure summary="hello" open>
      Went live today.
    </Disclosure>
  ),
  field: (
    <>
      <Field label="Name" hint="Small letters." error="Fill in a name." defaultValue="hello" />
      <TextArea label="About it" defaultValue="Keeps what I want to remember." />
    </>
  ),
  form: <Editor />,
  message: (
    <>
      <Button onClick={() => tell('Saved.')}>Save</Button>
      <Messages close="Close" />
    </>
  ),
  'mode-switch': <ModeSwitch />,
  popover: <Popover button={(props) => <Button {...props}>Share</Button>}>Ann may look.</Popover>,
  select: (
    <Select label="Who may see it" defaultValue="family">
      <option value="me">Only me</option>
      <option value="family">Family</option>
    </Select>
  ),
  tooltip: (
    // In a line of text, where a `div` would be wrong.
    <p>
      Gone in 30 days.{' '}
      <Tooltip text="With every copy of it">{(props) => <Button {...props}>Bin</Button>}</Tooltip>
    </p>
  ),

  // Wrong on purpose, to see that the test finds it.
  'wrong-text': <p>Drawn by the {isServer ? 'server' : 'browser'}</p>,
  'wrong-attribute': <p title={isServer ? 'server' : 'browser'}>Drawn</p>,
};

export function Part({ name }: { name: string }) {
  useEffect(() => {
    document.documentElement.dataset.taken = 'over';
  }, []);
  return parts[name];
}
