import { Button } from '@vyoh/ui/button';
import { Disclosure } from '@vyoh/ui/disclosure';
import { ModeSwitch } from '@vyoh/ui/mode-switch';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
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
        <div className="ui-field">
          <label className="ui-field-label" htmlFor="name">
            Name
          </label>
          <input className="ui-input" id="name" autoComplete="off" />
        </div>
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

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>{location.search === '?sheets' ? <Sheets /> : <Page />}</StrictMode>,
  );
}
