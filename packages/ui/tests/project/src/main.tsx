import { Button } from '@vyoh/ui/button';
import { Checkbox } from '@vyoh/ui/checkbox';
import { Dialog } from '@vyoh/ui/dialog';
import { Disclosure } from '@vyoh/ui/disclosure';
import { Field, TextArea } from '@vyoh/ui/field';
import { ModeSwitch } from '@vyoh/ui/mode-switch';
import { Select } from '@vyoh/ui/select';
import { type ReactNode, StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AnswerPage } from './answer.tsx';
import { FiguresPage } from './figures.tsx';
import { FormPage } from './form.tsx';
import { CornersPage, LayersPage } from './layers.tsx';
import { LinesPage } from './lines.tsx';
import { ListPage } from './list.tsx';
import { MomentPage } from './moment.tsx';
import { NumberedPage, RoutedPage } from './pages.tsx';
import { Alert, AlertDescription, AlertTitle } from './shadcn/alert.tsx';
import { Textarea } from './shadcn/textarea.tsx';
import { Sheets } from './sheets.tsx';
import './styles.css';

const PROJECTS = [
  { name: 'hello', state: 'fine', colour: 'text-success', since: '2 min' },
  { name: 'Engram', state: 'late', colour: 'text-warning', since: '26 h' },
  { name: 'vyoh.gg', state: 'broken', colour: 'text-destructive', since: '9 min' },
];

function Page() {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(0);
  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-4 py-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">A small project</h1>
        <ModeSwitch />
      </header>

      <section aria-label="Projects" className="divide-y overflow-hidden rounded-lg border bg-card">
        {PROJECTS.map(({ name, state, colour, since }) => (
          <Disclosure
            key={name}
            open={name === 'Engram'}
            summary={
              <>
                <span className="flex-1 font-semibold">{name}</span>
                <span className={colour}>{state}</span>
                <span className="w-14 text-right font-figures text-muted-foreground">{since}</span>
              </>
            }
          >
            <p className="mb-3 text-muted-foreground">The last deploys of {name}.</p>
            <Button variant="outline">Check {name}</Button>
          </Disclosure>
        ))}
      </section>

      <form
        className="grid gap-4 rounded-lg border bg-card p-4"
        onSubmit={(event) => {
          event.preventDefault();
          setSaved(saved + 1);
        }}
      >
        <Field label="Name" autoComplete="off" className="max-w-sm" />
        <Field
          label="Not shown"
          id="own"
          aria-describedby="elsewhere"
          hint="Help."
          error="Wrong."
          style={{ order: 1 }}
          hidden
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" busy={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
          <Button variant="outline" onClick={() => setBusy(!busy)}>
            {busy ? 'Stop' : 'Take long'}
          </Button>
          <Button variant="quiet" className="px-10">
            Cancel
          </Button>
          <Button variant="danger" className="ml-auto">
            Delete
          </Button>
          <Button variant="outline" icon aria-label="Close">
            ✕
          </Button>
          <output className="text-sm text-muted-foreground">Saved {saved} times</output>
        </div>
      </form>

      <NewPage />

      <section aria-label="Copied from shadcn" className="grid gap-4">
        <Alert>
          <AlertTitle>Copied from shadcn</AlertTitle>
          <AlertDescription>It has the look of this project.</AlertDescription>
        </Alert>
        <Textarea aria-label="Copied from shadcn too" placeholder="Something quiet" />
      </section>

      <section aria-label="Both modes" className="grid grid-cols-2 gap-4">
        <p className="col-span-2 dark:underline">As the page</p>
        <div data-mode="light" className="rounded-lg border bg-card p-4">
          <p className="dark:underline">Always light</p>
        </div>
        <div data-mode="dark" className="rounded-lg border bg-card p-4">
          <p className="dark:underline">Always dark</p>
        </div>
      </section>

      <footer>
        <ModeSwitch aria-label="Light or dark, once more" />
      </footer>
    </main>
  );
}

/** A form in a dialog, with each kind of field. */
function NewPage() {
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState(0);
  const [error, setError] = useState<string>();
  const [made, setMade] = useState('nothing');
  return (
    <section aria-label="Dialog" className="flex flex-wrap items-center gap-3">
      <Button variant="outline" onClick={() => setOpen(true)}>
        New page
      </Button>
      <output className="text-sm text-muted-foreground">
        Made {made}, closed {closed} times
      </output>
      <Dialog
        title="New page"
        open={open}
        onClose={() => {
          setClosed(closed + 1);
          setOpen(false);
        }}
      >
        <form
          className="grid gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const said = new FormData(event.currentTarget);
            setError(said.get('title') ? undefined : 'Give it a title.');
            if (!said.get('title')) return;
            setMade([...said.values()].join(', '));
            setOpen(false);
          }}
        >
          <Field
            label="Title"
            name="title"
            autoComplete="off"
            hint="As in the list."
            error={error}
          />
          <TextArea label="What it is for" name="purpose" rows={3} />
          <Select label="Who may see it" name="audience" defaultValue="family">
            <option value="me">Only me</option>
            <option value="family">Family</option>
            <option value="everyone">Everyone</option>
          </Select>
          <Checkbox label="Keep a copy every night" name="copy" hint="For 90 days." />
          <div className="ui-dialog-buttons">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Make it</Button>
          </div>
        </form>
      </Dialog>
    </section>
  );
}

const root = document.getElementById('root');
if (root) {
  const pages: Record<string, ReactNode> = {
    '?sheets': <Sheets />,
    '?figures': <FiguresPage />,
    '?lines': <LinesPage />,
    '?moment': <MomentPage />,
    '?form': <FormPage />,
    '?layers': <LayersPage />,
    '?answer': <AnswerPage />,
    '?list': <ListPage />,
    '?list-by-hand': <ListPage onlyByHand />,
    '?corners': <CornersPage />,
    '?pages': <NumberedPage />,
    '?page=1': <RoutedPage />,
    '?page=62': <RoutedPage />,
  };
  createRoot(root).render(<StrictMode>{pages[location.search] ?? <Page />}</StrictMode>);
}
