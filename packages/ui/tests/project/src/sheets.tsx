// One sheet for each part, with all its states, in light and in dark. The pipeline takes
// pictures of them. `/?sheets` in the small project shows them.

import { Bar, type BarOfRow, Bars } from '@vyoh/ui/bars';
import { Button, type ButtonProps } from '@vyoh/ui/button';
import { Checkbox } from '@vyoh/ui/checkbox';
import { Choice } from '@vyoh/ui/choice';
import { Disclosure } from '@vyoh/ui/disclosure';
import { Field, TextArea } from '@vyoh/ui/field';
import { Icon } from '@vyoh/ui/icon';
import { IconButton } from '@vyoh/ui/icon-button';
import {
  arrowUpRightIcon,
  databaseIcon,
  ellipsisIcon,
  folderIcon,
  plusIcon,
  xIcon,
} from '@vyoh/ui/icons';
import { Lines, type Values } from '@vyoh/ui/lines';
import { ListEnd } from '@vyoh/ui/list-end';
import { ModeSwitch } from '@vyoh/ui/mode-switch';
import { MomentSlider, Moments, useKeptMoment } from '@vyoh/ui/moment';
import { NoAnswer } from '@vyoh/ui/no-answer';
import { Pages } from '@vyoh/ui/pages';
import { Select, type SelectProps } from '@vyoh/ui/select';
import { SortHeading, Table } from '@vyoh/ui/table';
import { createRef, type ReactNode, useEffect } from 'react';
import { answerTexts, noAnswer } from './answer.tsx';
import { listTexts, someList } from './list.tsx';
import { somePages } from './pages.tsx';

const nowhere = createRef<HTMLElement>();
const VARIANTS = ['primary', 'outline', 'quiet', 'danger'] as const;
const STATES = ['hover', 'active', 'focus-visible'] as const;

/** Holds what is in it in a state, once `pictures.spec.ts` has prepared the styles for that. */
function In(props: { state: (typeof STATES)[number]; of: string; children: ReactNode }) {
  const hold = (box: HTMLDivElement | null) => {
    for (const part of box?.querySelectorAll(props.of) ?? []) part.classList.add(props.state);
  };
  return <div ref={hold}>{props.children}</div>;
}

/** Numbers that go up and down, the same in each picture. */
const wave = (count: number, middle: number, swing: number): number[] =>
  Array.from({ length: count }, (_, i) => middle + swing * Math.sin(i / 4) + ((i * 7) % 5));
const memory = wave(72, 60, 8);
const busy: Values = memory.map((value, i) => (i > 40 && i < 46 ? null : value));

/** Chooses a moment, as a click on a graph does. */
function Kept({ step }: { step: number }) {
  const [, keep] = useKeptMoment();
  useEffect(() => keep(step), [keep, step]);
  return null;
}
const PERIODS = [
  { value: 'day', text: 'Day' },
  { value: 'week', text: 'Week' },
  { value: 'month', text: 'Month' },
] as const;
const period = <Choice label="Period" options={PERIODS} value="week" onChange={() => {}} />;

type SheetProps = { part: string; isWide?: boolean; children: ReactNode };

function Sheet({ part, isWide = false, children }: SheetProps) {
  return (
    <section aria-label={part} className={`grid ${isWide ? 'w-180' : 'w-240 grid-cols-2'}`}>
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

/** Puts a file in a field, as someone who chose one. */
const choose = (name: string) => (field: HTMLInputElement | null) => {
  const files = new DataTransfer();
  files.items.add(new File([], name));
  if (field) field.files = files.files;
};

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

function Audience(props: Omit<SelectProps, 'children'>) {
  return (
    <Select {...props} defaultValue="family">
      <option value="me">Only me</option>
      <option value="family">Family</option>
      <option value="everyone" disabled>
        Everyone
      </option>
    </Select>
  );
}

/** A message as `Messages` draws it. */
function Told({ action, children }: { action?: string; children: ReactNode }) {
  return (
    <li className="ui-message">
      <span>{children}</span>
      {action && <Button variant="outline">{action}</Button>}
      <Button variant="quiet" icon aria-label="Close">
        <Icon of={xIcon} />
      </Button>
    </li>
  );
}

/** Nights of backups, with one that was late and one without. */
const NIGHTS: BarOfRow[] = [
  { label: 'Mon', value: 36.1, text: '36.1 MB' },
  { label: 'Tue', value: 36.8, text: '36.8 MB' },
  { label: 'Wed', value: 37, text: '37 MB', state: 'warning' },
  { label: 'Thu', value: null, text: 'failed', state: 'danger' },
  { label: 'Fri', value: 21.4, text: '21.4 MB' },
  { label: 'Sat', value: 0, text: '0 MB' },
  { label: 'Sun', value: 38.2, text: '38.2 MB' },
];
const MANY: BarOfRow[] = Array.from({ length: 30 }, (_, i) => {
  const value = i === 12 ? null : 20 + ((i * 7) % 11);
  return {
    label: `${i + 1} Dec`,
    value,
    text: value === null ? 'failed' : `${value} MB`,
    state: i === 12 ? 'danger' : i === 20 ? 'warning' : undefined,
  };
});

function Projects({ sort }: { sort: string }) {
  const link = (props: { className: string; children: ReactNode }) => <a {...props} href="#sort" />;
  return (
    <Table label="Projects">
      <thead>
        <tr>
          <SortHeading by="name" sort={sort} link={link}>
            Name
          </SortHeading>
          <th scope="col">Server</th>
          <SortHeading by="memory" sort={sort} link={link} className="ui-number">
            Memory
          </SortHeading>
        </tr>
      </thead>
      <tbody>
        {[
          ['artifacts', 'vyoh', '104 MB'],
          ['hello', 'vyoh', '71 MB'],
          ['status.vyoh.gg', 'argus', '18 MB'],
        ].map(([name, server, memory]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <td>{server}</td>
            <td className="ui-number">{memory}</td>
          </tr>
        ))}
      </tbody>
    </Table>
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
        <Field label="Name" defaultValue="hello" />
        <In state="focus-visible" of="input">
          <Field
            label="Address"
            placeholder="notes.vyoh.gg"
            hint="Only small letters, figures and dashes."
          />
        </In>
        <Field
          label="With an error"
          defaultValue="Notes!"
          error="This name has a capital and a sign."
        />
        <Field label="Made on" defaultValue="2026-12-27" disabled />
        <TextArea
          label="One sentence about it"
          rows={2}
          defaultValue="Keeps what I want to remember."
        />
      </Sheet>

      <Sheet part="select">
        <Audience label="Closed" />
        <In state="focus-visible" of="select">
          <Audience label="With the focus" hint="You can change this later." />
        </In>
        <Audience label="With an error" error="Nobody else can see it yet." />
        <Audience label="Disabled" disabled />
      </Sheet>

      <Sheet part="checkbox">
        <Checkbox label="Not ticked" />
        <Checkbox label="Ticked" defaultChecked />
        <In state="focus-visible" of="input">
          <Checkbox label="With the focus" defaultChecked hint="Every night, for 90 days." />
        </In>
        <Checkbox
          label="With an error, and with so many words that they do not fit beside the box on one line"
          error="Tick this first."
        />
        <Checkbox label="With both" hint="Every night, for 90 days." error="Tick this first." />
        <Checkbox label="Disabled" disabled />
        <Checkbox label="Ticked and disabled" defaultChecked disabled />
      </Sheet>

      <Sheet part="dialog">
        <dialog open className="ui-dialog static w-full" aria-label="Delete">
          <h2 className="ui-dialog-title">Delete hello?</h2>
          <p>Its page goes offline at once. The copies of its database stay for 90 days.</p>
          <div className="ui-dialog-buttons">
            <Button variant="outline">Keep it</Button>
            <Button variant="danger">Delete it</Button>
          </div>
        </dialog>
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

      <Sheet part="file">
        <Field type="file" label="Not chosen yet" />
        <In state="hover" of="input">
          <Field type="file" label="Under the pointer" hint="A page of HTML, up to 5 MB." />
        </In>
        <In state="focus-visible" of="input">
          <Field type="file" label="With the focus" ref={choose('map.html')} />
        </In>
        <Field
          type="file"
          label="With an error"
          ref={choose('everything-that-i-want-to-remember-about-the-summer-in-rome.html')}
          error="This file is 6.2 MB, and the most is 5 MB."
        />
        <Field type="file" label="Disabled" disabled />
      </Sheet>

      {/* These three as they are when they are open, in their place on the sheet. */}
      <Sheet part="popover">
        <div className="ui-popover static">
          <p className="mb-3">Ann may look, and Ben may change what is on this page.</p>
          <Button>Add someone</Button>
        </div>
      </Sheet>

      <Sheet part="tooltip">
        <span className="ui-tooltip static">Goes in 30 days</span>
        <span className="ui-tooltip static">
          With so many words that they do not fit beside each other on one line
        </span>
      </Sheet>

      <Sheet part="message">
        {/* As wide as the column, which the longest one would make wider. */}
        <div className="w-112">
          <ol className="ui-messages static">
            <Told>Saved.</Told>
            <Told action="Undo">Page removed.</Told>
            <Told action="Undo">
              The page that you made last summer in Rome is removed, with every copy of it.
            </Told>
          </ol>
        </div>
        <p className="ui-only-read">Nobody sees this.</p>
      </Sheet>

      <Sheet part="table">
        <Projects sort="name" />
        <In state="hover" of="a">
          <Projects sort="-memory" />
        </In>
        <In state="focus-visible" of="a">
          <Projects sort="" />
        </In>
        {/* Too narrow for it, as a phone is. */}
        <div className="w-52">
          <Projects sort="-memory" />
        </div>
      </Sheet>

      <Sheet part="bars">
        <Bar value={71} max={256} />
        <Bar value={1} max={5000} />
        <Bar value={9} max={8} className="text-destructive" />
        <Bars label="Backups of a week" bars={NIGHTS} />
        <Bars label="Backups of a month" bars={MANY} />
      </Sheet>

      <Sheet part="list-end">
        <ListEnd list={someList} texts={listTexts} onlyByHand />
        <ListEnd list={{ ...someList, isFetchingNextPage: true }} texts={listTexts} />
        <ListEnd
          list={{ ...someList, isError: true, isFetchNextPageError: true }}
          texts={listTexts}
        />
        <ListEnd list={{ ...someList, hasNextPage: false }} texts={listTexts} />
        <ListEnd list={{ ...someList, data: undefined, hasNextPage: false }} texts={listTexts} />
      </Sheet>

      <Sheet part="pages" isWide>
        <Pages {...somePages} page={5} />
        <Pages {...somePages} page={1} />
        <Pages {...somePages} page={62} />
        <In state="hover" of="a">
          <Pages {...somePages} page={2} total={60} />
        </In>
        <In state="focus-visible" of="a">
          <Pages {...somePages} page={3} total={100} />
        </In>
        <Pages {...somePages} page={1} total={7} />
        <Pages {...somePages} page={9} total={60} />
        {/* As narrow as a phone. */}
        <div className="w-72">
          <Pages {...somePages} page={5} />
        </div>
      </Sheet>

      <Sheet part="no-answer">
        <NoAnswer query={noAnswer} texts={answerTexts} focus={nowhere} />
        <NoAnswer
          query={{ ...noAnswer, isFetching: false, errorUpdateCount: 1 }}
          texts={answerTexts}
          focus={nowhere}
        />
        <NoAnswer
          query={{ ...noAnswer, errorUpdateCount: 1 }}
          texts={answerTexts}
          focus={nowhere}
        />
      </Sheet>

      <Sheet part="lines">
        <Lines
          label="With all it can have"
          lines={[{ values: busy, highest: memory.map((value) => value + 12) }]}
          max={100}
          limit={{ value: 100, text: '512 MB' }}
          after={1}
          marks={[
            { at: 12.5, text: 'Deploy 21' },
            { at: 30, text: 'Late', state: 'warning' },
            { at: 72.8, text: 'Failed', state: 'danger' },
          ]}
          spans={[{ from: 54, until: 57, text: 'Down for 3 hours' }]}
        />
        <div className="rounded-lg border bg-card p-4">
          <Lines
            label="Two lines, higher"
            className="h-36"
            lines={[
              { name: 'in', values: memory },
              { name: 'out', values: wave(72, 30, 14) },
            ]}
            max={90}
          />
        </div>
        <Lines
          label="A disk that fills up"
          lines={[{ values: wave(30, 60, 0).map((value, i) => value + i / 2) }]}
          max={100}
          limit={{ value: 85, text: '20 GB left' }}
          after={30}
          ahead={{ at: 48, to: 85, state: 'warning' }}
        />
        <Lines
          label="The same without a warning, and since a while"
          lines={[{ values: wave(30, 20, 2).map((value, i) => (i < 12 ? null : value)) }]}
          max={100}
          limit={{ value: 4, text: 'As low as the words can go' }}
          first={12}
          after={10}
          ahead={{ at: 40, to: 30, state: undefined }}
        />
        <Lines label="One value" lines={[{ values: [null, 5, null] }]} max={10} />
        <Lines label="Nothing yet" lines={[{ values: [null, null] }]} max={10} first={2} />
        <Lines
          label="Past its height, and broken off"
          lines={[{ values: [4, 9, 14, 6, null, null] }]}
          max={10}
          ahead={{ at: 5.5, to: 0, state: 'danger' }}
        />
      </Sheet>

      <Sheet part="moment">
        <Moments count={72} after={1} className="grid gap-4">
          <Kept step={24} />
          <MomentSlider aria-label="A moment" say={String} />
          <Lines label="Memory" lines={[{ values: memory }]} max={100} after={1} />
          <Lines label="With its days" apart lines={[{ values: memory }]} max={100} after={72} />
        </Moments>
        <Moments count={72}>
          <MomentSlider aria-label="Now" say={String} />
          <Lines label="Memory now" lines={[{ values: memory }]} max={100} />
        </Moments>
        <In state="focus-visible" of="input">
          <Moments count={72}>
            <Kept step={0} />
            <MomentSlider aria-label="The first, with the focus" say={String} />
          </Moments>
        </In>
      </Sheet>

      <Sheet part="choice">
        <div>{period}</div>
        <In state="hover" of="input:not(:checked)">
          {period}
        </In>
        <In state="focus-visible" of="input:checked">
          {period}
        </In>
      </Sheet>

      <Sheet part="icon">
        <div className="flex flex-wrap gap-3">
          {VARIANTS.map((variant) => (
            <Button key={variant} variant={variant}>
              <Icon of={plusIcon} />
              Add
            </Button>
          ))}
          <Button busy>
            <Icon of={plusIcon} />
            Adding
          </Button>
        </div>
        <ButtonInEachState variant="outline" icon aria-label="Close">
          <Icon of={xIcon} />
        </ButtonInEachState>
        <p>
          The backup is on{' '}
          <a className="underline" href="#site">
            another site <Icon of={arrowUpRightIcon} />
          </a>
          , with every copy of the last 90 days.
        </p>
        <ul className="grid gap-1 text-sm">
          <li>
            <Icon of={folderIcon} className="text-muted-foreground" /> Summer in Rome
          </li>
          <li>
            <Icon of={databaseIcon} className="text-muted-foreground" /> Database
          </li>
        </ul>
        <h2 className="text-2xl">
          <Icon of={databaseIcon} /> In a heading
        </h2>
      </Sheet>

      <Sheet part="icon-button">
        {([undefined, 'outline', 'primary', 'danger'] as const).map((variant) => (
          <div key={variant ?? 'none'} className="flex flex-wrap gap-3">
            <IconButton icon={ellipsisIcon} label="More" variant={variant} />
            {STATES.map((state) => (
              <In key={state} state={state} of="button">
                <IconButton icon={ellipsisIcon} label="More" variant={variant} />
              </In>
            ))}
            <IconButton icon={ellipsisIcon} label="More" variant={variant} busy />
            <IconButton icon={xIcon} label="Close" variant={variant} />
          </div>
        ))}
      </Sheet>
    </main>
  );
}
