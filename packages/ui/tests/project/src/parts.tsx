// Every part once, for `server.spec.ts`: the server draws it, and a browser takes it over.

import { Bar, Bars } from '@vyoh/ui/bars';
import { Button } from '@vyoh/ui/button';
import { Checkbox } from '@vyoh/ui/checkbox';
import { Choice } from '@vyoh/ui/choice';
import { Dialog } from '@vyoh/ui/dialog';
import { Disclosure } from '@vyoh/ui/disclosure';
import { Field, TextArea } from '@vyoh/ui/field';
import { Icon } from '@vyoh/ui/icon';
import { IconButton } from '@vyoh/ui/icon-button';
import { plusIcon, xIcon } from '@vyoh/ui/icons';
import { Lines } from '@vyoh/ui/lines';
import { ListEnd } from '@vyoh/ui/list-end';
import { Messages, tell } from '@vyoh/ui/message';
import { ModeSwitch } from '@vyoh/ui/mode-switch';
import { MomentSlider, Moments } from '@vyoh/ui/moment';
import { NoAnswer } from '@vyoh/ui/no-answer';
import { Pages } from '@vyoh/ui/pages';
import { Popover } from '@vyoh/ui/popover';
import { RelativeTime } from '@vyoh/ui/relative-time';
import { Select } from '@vyoh/ui/select';
import { SortHeading, Table } from '@vyoh/ui/table';
import { Tooltip } from '@vyoh/ui/tooltip';
import { createRef, type ReactNode, useEffect, useState } from 'react';
import { answerTexts, noAnswer } from './answer.tsx';
import { Editor } from './form.tsx';
import { listTexts, someList } from './list.tsx';
import { somePages } from './pages.tsx';

// A name is no drawing.
// @ts-expect-error
export const named = <Icon of="sun" />;
// Nobody would know what it does.
// @ts-expect-error
export const nameless = <IconButton icon={xIcon} />;
// Its tooltip needs this one.
// @ts-expect-error
export const deaf = <IconButton icon={xIcon} label="Close" onFocus={() => {}} />;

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

/** Counts seconds, so that the browser always comes to another text than the server did. */
const secondsAgo = (at: string | Date, now: Date) => {
  const passed = now.getTime() - new Date(at).getTime();
  return { text: `${Math.floor(passed / 1000)} s ago`, changesIn: 1000 - (passed % 1000) };
};

export const parts: Record<string, ReactNode> = {
  bars: (
    <>
      <Bar value={71} max={256} label="71 of 256 MB" />
      <Bars label="Backups" bars={[{ label: 'Mon', value: 38, text: '38 MB' }]} />
    </>
  ),
  button: <Button busy>Save</Button>,
  checkbox: <Checkbox label="Keep a copy" hint="Every night." error="Tick this." defaultChecked />,
  choice: (
    <Choice
      label="Period"
      options={[
        { value: 'day', text: 'Day' },
        { value: 'week', text: 'Week' },
      ]}
      value="week"
      onChange={() => {}}
    />
  ),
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
  icon: (
    <Button>
      <Icon of={plusIcon} /> Add
    </Button>
  ),
  'icon-button': <IconButton icon={xIcon} label="Close" />,
  'list-end': (
    <ListEnd list={{ ...someList, isError: true, isFetchNextPageError: true }} texts={listTexts} />
  ),
  lines: (
    <Lines
      label="Memory of hello: 174 MB of 512"
      lines={[{ values: [170, null, 174], highest: [181, null, 175] }]}
      max={512}
      limit={{ value: 512, text: '512 MB' }}
      after={1}
      marks={[{ at: 0.3, text: 'Deploy 22' }]}
      spans={[{ from: 1, until: 1.5, text: 'Down' }]}
      ahead={{ at: 4, to: 180, state: 'warning' }}
    />
  ),
  message: (
    <>
      <Button onClick={() => tell('Saved.')}>Save</Button>
      <Messages close="Close" />
    </>
  ),
  'mode-switch': <ModeSwitch />,
  moment: (
    <Moments count={3} start={1000}>
      <MomentSlider aria-label="Moment" say={(step) => (step === null ? 'Now' : `Hour ${step}`)} />
      <Lines label="Memory" lines={[{ values: [1, 2, 3] }]} max={3} />
    </Moments>
  ),
  'no-answer': (
    <NoAnswer
      query={{ ...noAnswer, errorUpdateCount: 1 }}
      texts={answerTexts}
      focus={createRef()}
    />
  ),
  pages: <Pages {...somePages} page={5} />,
  popover: <Popover button={(props) => <Button {...props}>Share</Button>}>Ann may look.</Popover>,
  'relative-time': <RelativeTime at="2026-12-28T17:05:00Z" ago={secondsAgo} />,
  select: (
    <Select label="Who may see it" defaultValue="family">
      <option value="me">Only me</option>
      <option value="family">Family</option>
    </Select>
  ),
  table: (
    <Table label="Projects">
      <thead>
        <tr>
          <SortHeading by="name" sort="-name" link={(props, next) => <a {...props} href={next} />}>
            Name
          </SortHeading>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">hello</th>
        </tr>
      </tbody>
    </Table>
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
