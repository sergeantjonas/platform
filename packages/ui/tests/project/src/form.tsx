// A form with every kind of field, on a page of a router and in a dialog.

import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
  useBlocker,
} from '@tanstack/react-router';
import { Button } from '@vyoh/ui/button';
import { Checkbox } from '@vyoh/ui/checkbox';
import { Dialog } from '@vyoh/ui/dialog';
import { Disclosure } from '@vyoh/ui/disclosure';
import { Field, TextArea } from '@vyoh/ui/field';
import { type Form, useForm } from '@vyoh/ui/form';
import { Select } from '@vyoh/ui/select';
import { useEffect, useRef, useState } from 'react';
import * as z from 'zod/mini';
import { ask } from './ask.ts';

const pageSchema = z.object({
  id: z.uuid(),
  title: z.string().check(z.minLength(3, 'At least 3 letters.')),
  purpose: z.string(),
  audience: z.enum(['me', 'family'], 'Choose one.'),
  size: z.optional(z.number('A number.').check(z.lte(10, 'At most 10.'))),
  until: z.optional(z.iso.date()),
  copy: z.boolean(),
  tags: z.array(z.enum(['red', 'blue'], 'No such tag.')),
  guests: z.array(z.object({ name: z.string().check(z.minLength(1, 'Who?')) })),
  file: z.optional(z.file().check(z.maxSize(10, 'At most 10 bytes.'))),
  note: z.string().check(z.maxLength(5, 'At most 5 letters.')),
});
const madeSchema = z.object({ id: z.string() });

const texts = { unreadable: 'This cannot be read.', notSent: 'Not sent. It is all still here.' };
const ID = '0b0e7a52-6a86-4f3c-9d0c-5f7f3c2f9f11';

/** A name that the schema does not have is not one that compiles. */
export function names(form: Form<'title' | 'guests.0.name'>, own: ReturnType<typeof usePage>) {
  form.field('title');
  own.field('guests.12.name');
  own.field('tags');
  // @ts-expect-error
  own.field('titel');
  // @ts-expect-error
  own.field('guests');
  // @ts-expect-error
  own.field('guests.0.nam');
  // @ts-expect-error
  own.field('guests.first.name');
  // @ts-expect-error
  own.field('file.size');
}

const usePage = (done?: () => unknown) =>
  useForm(pageSchema, {
    texts,
    // A file goes on its own, because JSON has no place for it.
    send: ({ file, ...body }) =>
      file
        ? ask('/api/pages/file', madeSchema, { body: file })
        : ask('/api/pages', madeSchema, { body }),
    done: () => done?.(),
  });

export function Editor() {
  const draws = useRef(0);
  useEffect(() => {
    draws.current += 1;
    document.body.dataset.draws = String(draws.current);
  });
  const [made, setMade] = useState(0);
  const form = usePage(() => {
    setMade((made) => made + 1);
    // As a page that takes a moment to open.
    if (location.hash === '#wait') return new Promise((go) => addEventListener('go', go));
  });
  return (
    <>
      <form {...form.props} aria-label="Page" className="grid gap-4">
        {form.refusal && (
          <p role="alert" className="ui-error whitespace-pre-line">
            {form.refusal}
          </p>
        )}
        <input type="hidden" name="id" defaultValue={ID} />
        <Field label="Title" {...form.field('title')} />
        <TextArea label="Purpose" {...form.field('purpose')} />
        <Select label="Audience" {...form.field('audience')}>
          <option value="">Choose</option>
          <option value="me">Only me</option>
          <option value="family">Family</option>
        </Select>
        <Field label="Size" type="number" {...form.field('size')} />
        <Field label="Until" type="date" {...form.field('until')} />
        <Checkbox label="Keep a copy" {...form.field('copy')} />
        <Select label="Tags" multiple {...form.field('tags')}>
          <option value="red">Red</option>
          <option value="blue">Blue</option>
        </Select>
        <Field label="Guest" {...form.field('guests.0.name')} />
        <Field label="File" type="file" {...form.field('file')} />
        <Disclosure summary="More">
          <Field label="Note" {...form.field('note')} />
        </Disclosure>
        <Field label="Never asked" disabled name="never" />
        <Button type="submit" busy={form.isSending}>
          Save
        </Button>
      </form>
      <Button onClick={() => document.querySelector('form')?.requestSubmit()}>Send too</Button>
      <output>Made {made}</output>
    </>
  );
}

function Leave({ open, stay, leave }: { open: boolean; stay: () => void; leave: () => void }) {
  return (
    <Dialog title="Throw away what you typed?" open={open} onClose={stay}>
      <div className="ui-dialog-buttons">
        <Button variant="outline" onClick={stay}>
          Keep
        </Button>
        <Button variant="danger" onClick={leave}>
          Throw away
        </Button>
      </div>
    </Dialog>
  );
}

const titleSchema = z.object({ title: z.string().check(z.minLength(3, 'At least 3 letters.')) });

/** The same in a dialog, which asks before it closes. */
function InDialog() {
  const [isOpen, setOpen] = useState(false);
  const [isAsking, setAsking] = useState(false);
  const [done, setDone] = useState(0);
  const form = useForm(titleSchema, {
    texts,
    send: (body) => ask('/api/pages', madeSchema, { body }),
    done: () => {
      setDone((done) => done + 1);
      setOpen(false);
    },
  });
  const close = () => (form.isDirty() ? setAsking(true) : setOpen(false));
  return (
    <>
      <Button onClick={() => setOpen(true)}>New page</Button>
      <output>Done {done}</output>
      <Leave
        open={isAsking}
        stay={() => setAsking(false)}
        leave={() => {
          setAsking(false);
          setOpen(false);
        }}
      />
      <Dialog
        title="New page"
        open={isOpen}
        onClose={() => setOpen(false)}
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
      >
        <form {...form.props}>
          {form.refusal && (
            <p role="alert" className="ui-error whitespace-pre-line">
              {form.refusal}
            </p>
          )}
          {/* Firefox can take an Escape for its own list of what was typed before. */}
          <Field label="Name" autoComplete="off" {...form.field('title')} />
          <div className="ui-dialog-buttons">
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" busy={form.isSending}>
              Make it
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/** Takes longer for two letters than for more, as a check that asks someone can. */
const slowSchema = z.object({
  title: z.string().check(
    z.refine(async (title) => {
      if (title.length < 3) await new Promise((resolve) => setTimeout(resolve, 200));
      return title.length >= 3;
    }, 'At least 3 letters.'),
  ),
});

/** A page of the app, which asks before someone goes to another one. */
function Settings() {
  const form = useForm(slowSchema, { texts, send: async () => {} });
  const leaving = useBlocker({
    shouldBlockFn: form.isDirty,
    enableBeforeUnload: false,
    withResolver: true,
  });
  return (
    <>
      <form {...form.props}>
        <Field label="Heading" {...form.field('title')} />
        <Button type="submit">Keep it</Button>
      </form>
      <Leave
        open={leaving.status === 'blocked'}
        stay={() => leaving.reset?.()}
        leave={() => leaving.proceed?.()}
      />
    </>
  );
}

const moveSchema = z.object({ folder: z.optional(z.string()) });

/** A list that changes while its form is open, and a request that the page stops itself. */
function Move() {
  const [folders, setFolders] = useState(['Rome', 'Oslo', 'Bonn']);
  const [chosen, setChosen] = useState('Oslo');
  const [stop] = useState(() => new AbortController());
  const form = useForm(moveSchema, {
    texts,
    send: (body) => ask('/api/pages', madeSchema, { body, signal: stop.signal }),
  });
  const options = folders.map((name) => (
    <option key={name} value={name}>
      {name}
    </option>
  ));
  return (
    <>
      <form {...form.props} aria-label="Move">
        {form.refusal && <p role="alert">{form.refusal}</p>}
        <Select label="Folder" defaultValue="Oslo" {...form.field('folder')}>
          {options}
          <option value="">No folder</option>
        </Select>
        <Button type="submit" busy={form.isSending}>
          Move it
        </Button>
      </form>
      <Select
        label="Held by the page"
        value={chosen}
        onChange={({ currentTarget }) => setChosen(currentTarget.value)}
      >
        {options}
      </Select>
      <Select label="By its place" defaultValue="Oslo">
        {folders.map((name, place) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: an app can do this too.
          <option key={place}>{name}</option>
        ))}
      </Select>
      <Select label="Still to come" defaultValue="">
        {folders.length === 3 ? (
          <option value="" disabled>
            Loading…
          </option>
        ) : (
          options
        )}
      </Select>
      <Button onClick={() => stop.abort()}>Stop</Button>
      <Button onClick={() => setFolders(['Rome', 'Bonn'])}>Without Oslo</Button>
      <Button onClick={() => setFolders(['Rome', 'Oslo', 'Bonn'])}>With Oslo</Button>
      <Button
        onClick={() => {
          setFolders(['Rome', 'Bonn']);
          setChosen('Bonn');
        }}
      >
        Bonn for Oslo
      </Button>
    </>
  );
}

const rootRoute = createRootRoute({
  component: () => (
    <main className="mx-auto grid max-w-md gap-8 p-4">
      <Link to="/">Start</Link>
      <Link to="/other">Elsewhere</Link>
      <Outlet />
    </main>
  ),
});
const routeTree = rootRoute.addChildren([
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => (
      <>
        <Editor />
        <InDialog />
      </>
    ),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: Settings }),
  createRoute({ getParentRoute: () => rootRoute, path: '/move', component: Move }),
  createRoute({ getParentRoute: () => rootRoute, path: '/other', component: () => 'Elsewhere.' }),
]);
declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createRouter<typeof routeTree>>;
  }
}

/** Made only here, because a server has no address for it. */
export function FormPage() {
  const [router] = useState(() => createRouter({ routeTree }));
  return <RouterProvider router={router} />;
}
