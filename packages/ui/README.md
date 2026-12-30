# @vyoh/ui

What the projects on `vyoh.gg` share of how they look: the names of the colours and sizes, and the parts that have rules for the keyboard or a screen reader. Each project has a look of its own on top. The reasons are in [`docs/design-system.md`](https://github.com/sergeantjonas/platform/blob/main/docs/design-system.md). It is made for my own projects: there is no license to use it, and no support. The fonts in `looks/fonts` and the icons have licenses of their own, which are in `LICENSE`.

| Part                             | Holds                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| `tailwind.css`                   | the two files below, and the names of the tokens for Tailwind                         |
| `tokens.css`                     | the names, with a value for each that follows from the 15 of a look                   |
| `ui.css`                         | the parts, as classes                                                                 |
| `looks/neutral.css`              | the look of a project when nobody chooses, and the list of the 15 values              |
| `looks/platform.css`             | the look of sign-in, the gate and the console, for the reasons in `looks/platform.md` |
| `looks/*.css`                    | eight more looks that a project can start from, each with its reasons beside it       |
| `field`, `select`, `checkbox`    | what a form asks with, in React                                                       |
| `form`                           | the hook that checks a form and sends it                                              |
| `tooltip`, `popover`, `message`  | what appears above the page, in React                                                 |
| `table`, `bars`, `relative-time` | a table that sorts, bars, and how long ago something was, in React                    |
| `lines`, `moment`                | one or two lines over time, and the moment that all graphs share, in React            |
| `list-end`                       | what stands below a list that comes in pages, in React                                |
| `no-answer`                      | what stands in the place of an answer that is not there, in React                     |
| `pages`                          | the links to the numbered pages of a list, in React                                   |
| `button`, `dialog`, `disclosure` | the other parts in React                                                              |
| `choice`, `mode-switch`          | one out of a few that stay in view, and the one for light and dark, in React          |
| `icon`, `icon-button`            | draws one of the icons, and a button with only an icon, in React                      |
| `icons`                          | the icons of Lucide, each as one string, for a page with or without React             |
| `vite`                           | the plugin for Vite                                                                   |
| `mode.js`                        | sets a choice for light or dark before anything is drawn. The plugin puts it in place |
| `test`                           | the check of a look                                                                   |

## In a project

A new project has all of this from the start. For one from before, install it in the version of the project's other packages from here, which `pnpm verify` checks. Its one dependency holds only types. It names the versions of React, Tailwind, Vite and Playwright that it works with.

```sh
pnpm add --save-dev @vyoh/ui
```

The styles of the page, in this order:

```css
@import "tailwindcss";
@import "@vyoh/ui/tailwind.css";
@import "./look.css";
```

And the plugin in `vite.config.ts`:

```ts
import { ui } from '@vyoh/ui/vite';

export default defineConfig({
  plugins: [react(), tailwindcss(), ui()],
});
```

- **The plugin does four things.** It puts `mode.js` in the head of the page. It writes `data-mode` on `<html>` when the look says that it has only one mode. It keeps Vite from rewriting `light-dark()` for old browsers. And it writes `/licenses.txt`, with the license and the version of every package in the page. No page loads that file, and an app cannot turn it off.
- **The look is in `src/web/look.css`.** For another place inside `src/web`, name it: `ui({ look: 'src/web/styles/look.css' })`. The image is built with only that folder. The plugin does not see an `--only-mode` in a file that the look imports. Leave `build.cssTarget` out of `vite.config.ts`: Vite would add those browsers to ours.
- **Every colour and font has a class,** such as `bg-card`, `text-muted-foreground`, `border-brand` or `font-figures`. `rounded-lg` is the corner of the look, and a border without a colour gets `--border`. `transition-colors` moves as the look does, and not at all for who asked for less movement.
- **`dark:` follows the system,** a choice by hand, and a part of the page with its own `data-mode`, but not a dark part in a light part of a dark page.
- **A component copied from shadcn** takes on the look by itself. One that moves by another class, such as `animate-spin` or `duration-200`, needs `motion-reduce:` too.

## Icons

`@vyoh/ui/icons` has every icon of [Lucide](https://lucide.dev/icons). Each one is a string, the path of its drawing, so it works in React, in the HTML of a server and in a script. The build of an app keeps only the ones that it imports: ten add about 0.4 kB.

```tsx
import { Icon } from '@vyoh/ui/icon';
import { plusIcon } from '@vyoh/ui/icons';

<Button>
  <Icon of={plusIcon} />
  Add
</Button>;
```

Without React, with the class of `ui.css`:

```ts
import { arrowUpRightIcon, type IconPath } from '@vyoh/ui/icons';

const draw = (path: IconPath) =>
  `<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
```

- **The name** is that of Lucide with `Icon` behind it: `arrow-up-right` is `arrowUpRightIcon`.
- **A screen reader never hears of an icon.** The word beside it says what it is, or the name of a button with only an icon.
- **It is as large as the text beside it,** and has its colour. In a button with only an icon it is a little larger. Beside the name of a thing, such as a folder, give it the colour of quiet text.
- **How thick its lines are** is `--icon-line`, in units of the drawing, which is 24 high. It is 2, and a look with thin or thick letters gives another value. The arrows of a row that opens and of the numbered pages follow it from 1.5 px on. A browser rounds those down to whole pixels of the screen, so a small step may not show.

## The parts in React

```tsx
import { Button } from '@vyoh/ui/button';
import { Disclosure } from '@vyoh/ui/disclosure';
import { IconButton } from '@vyoh/ui/icon-button';
import { xIcon } from '@vyoh/ui/icons';
import { ModeSwitch } from '@vyoh/ui/mode-switch';

<Button busy={isSaving} onClick={save}>Save</Button>
<IconButton icon={xIcon} label={texts.close} onClick={close} />

<Disclosure summary="hello, 2 minutes ago">What is in the row.</Disclosure>

<ModeSwitch />
```

And for a form:

```tsx
import { Checkbox } from '@vyoh/ui/checkbox';
import { Dialog } from '@vyoh/ui/dialog';
import { Field, TextArea } from '@vyoh/ui/field';
import { Select } from '@vyoh/ui/select';

<Dialog title="New page" open={isOpen} onClose={() => setOpen(false)}>
  <form onSubmit={save}>
    <Field label="Title" name="title" hint="As in the list." error={errors.title} />
    <TextArea label="What it is for" name="purpose" rows={3} />
    <Select label="Who may see it" name="audience" defaultValue="me">
      <option value="me">Only me</option>
      <option value="everyone">Everyone</option>
    </Select>
    <Checkbox label="Keep a copy every night" name="copy" defaultChecked />
    <div className="ui-dialog-buttons">
      <Button variant="outline" onClick={() => setOpen(false)}>
        Cancel
      </Button>
      <Button type="submit">Make it</Button>
    </div>
  </form>
</Dialog>;
```

And what appears above the page, under "Tooltip, popover and message" below, and what shows many things at once, under "Table, bars and time" and "Lines over time".

Each takes what its element takes in React, such as `className`, `id` and `ref`. None has words of its own but the switch: the app gives them.

- **`Button`** is `primary` unless `variant` says `outline`, `quiet` or `danger`. While it is `busy` it ignores a click and does not send its form, and it keeps the focus, which `disabled` would take away.
- **`IconButton`** is a `Button` with only an icon, and `quiet` unless `variant` says something else. `label` is its name for a screen reader and its tooltip. A phone shows no tooltip, so take an icon that everyone knows, such as the cross or the three dots, and a word for the rest. It takes no `onFocus`, `onBlur`, `onPointerDown`, `onPointerEnter` or `onPointerLeave`, because the tooltip needs those. A link stays a link, with the classes `ui-button ui-button-quiet ui-button-icon` and an `aria-label`.
- **`Field`, `TextArea`, `Select` and `Checkbox`** are the browser's own `<input>`, `<textarea>`, `<select>` and checkbox, with a `label`, and a `hint` and an `error` when there are any. With an `error` the field gets its edge, and a screen reader reads the help and the error when it gets to the field. `className`, `style` and `hidden` are for the field with all that stands around it, and the rest is for the element.
- **A file** is a `Field` with `type="file"`. The button in it and its words are the browser's, in the language of the browser. Someone can also drop a file on it.
- **The open list of `Select`** has the look of the project in Chrome from 135 on, and in Safari from 27 on. Firefox and older versions show the list of the system. It opens to the side with the most room.
- **When the chosen option of a `Select` goes,** such as a folder that another tab removed, it stays at the end of the list until it comes back, or until the list is drawn again after someone chose another one. The browser would take the first one without a word. So the server still gets what was chosen, and has to refuse what is gone. Let it name the field in its list of issues, so that the message stands beside it. This counts for options that change when the `Select` is drawn again, and not for `multiple`. It does not help when the choice is missing from the start, so draw the `Select` once its options are there. An option that says that they are still to come has to be `disabled`, or it counts as chosen and stays too. A list that depends on another field needs a `key` of that field, or the old choice stays.
- **`Dialog`** is the browser's own `<dialog>`, above a page that waits. It opens and closes with `open`, and what is in it is only there while it is open, so a form in it starts empty each time. The first field or button gets the focus, or the one with `autoFocus`. After Escape, and after a `<form method="dialog">`, `onClose` has to set `open` to false, because the browser has closed it already. To keep it open at Escape, call `preventDefault()` in `onCancel`, as under "A form in a dialog". The browsers listen to that only a few times in a row, so the dialog asks them itself, in Chrome from 134, Firefox from 139 and Safari from 18.4 on. The back gesture of Android does not go through the dialog, and can still close it when it comes more than once. A click beside it does nothing, because a form would lose what was typed. A phone has no Escape, so give it a button that closes it.
- **`Disclosure`** is a row that opens, on the browser's own `<details>`. `open` is how it starts: the browser keeps what someone does with it, and React only touches it when `open` itself changes. `onToggle` tells when it opens or closes. Rows with the same `name` close each other, in browsers from September 2024 on. What is in a closed row is rendered too, so load what is heavy in `onToggle`. The lines between rows are the page's own. Give their frame `overflow: hidden` when it has round corners.
- **`ModeSwitch`** has the choices system, light and dark, each with its icon. The chosen one shows its word too, and it is as wide with each choice, so nothing beside it moves. It keeps the choice for every site under `vyoh.gg`. Two on one page always say the same. Leave it out of a project whose look has only one mode.

A test finds a choice by its role, as in `page.getByRole('radio', { name: 'Dark' }).check()`.

A test that measures colours in a dialog right after it opens asks for less movement first, with `page.emulateMedia({ reducedMotion: 'reduce' })`. The dialog is still appearing otherwise, and paler.

**A button that goes takes the focus along,** such as "Remove" in a row that is then gone, after a dialog asked. Put the focus on a heading that stays:

```tsx
flushSync(() => setOpen(undefined)); // of react-dom
heading.current?.focus(); // <h1 ref={heading} tabIndex={-1}>
```

A dialog that closes gives the focus back to the button that opened it. With `flushSync` that is over before the heading gets it.

**`Choice`** is one out of two to four that all stay in view, such as a period or a view. For more there is `Select`. It is a group of radio buttons, so the arrow keys work and a screen reader says how many there are:

```tsx
import { Choice } from '@vyoh/ui/choice';

<Choice
  label={texts.period}
  options={[
    { value: 'day', text: texts.day },
    { value: 'week', text: texts.week },
  ]}
  value={period}
  onChange={setPeriod}
/>;
```

The `text` can also be an icon with a word, and the class `ui-choice-icons` then shows the word of the chosen one only. The word has to be there for each, in a `<span>` after the icon, because it is the name of the button. `title` shows it for the mouse:

```tsx
const option = (value: View, word: string, icon: IconPath) => ({
  value,
  title: word,
  text: (
    <>
      <Icon of={icon} />
      <span>{word}</span>
    </>
  ),
});
```

`ModeSwitch` is one too, so a rule of the project on `ui-choice` counts for both. Neither takes `onKeyDown` or `onPointerDown`, because the focus ring needs those: Safari does not say `:focus-visible` after an arrow key in a group of radio buttons.

What each adds to the first visit, in a small project with React and compressed as our server does it: the button 0.12 kB, the row 0.07, the switch 0.8, the dialog 0.29, the form 1.3, a field or a checkbox 0.3, and a select 0.6, or 0.75 for those three together. The popover adds 0.66, the tooltip 0.61 and the message 1.0, or 1.8 for those three together. The bars add 0.42, the table 0.37 and the time 0.18, or 0.91 for those three together. The lines over time add 1.03, the moment that graphs share 0.91 and a choice 0.2, or 1.9 for those three together. The end of a list adds 0.95 and an answer that did not come 0.4, both with the button in it, and the numbered pages 0.66. A button with only an icon adds 0.9, or 0.1 where the button and the tooltip are there already. The styles of all parts together add 4.3 kB to the stylesheet of the page, and the script in the head is 0.2 kB.

## Tooltip, popover and message

All three are on the browser's own `popover`, which puts them above everything else. Our code gives them their place.

```tsx
import { Messages, tell } from '@vyoh/ui/message';
import { Popover } from '@vyoh/ui/popover';
import { Tooltip } from '@vyoh/ui/tooltip';

<Popover button={(props) => <Button {...props} variant="outline">{texts.share}</Button>}>
  <p>{texts.whoMayLook}</p>
</Popover>

<Tooltip text={texts.goneIn30Days}>
  {(props) => <Button {...props} variant="danger" onClick={remove}>{texts.remove}</Button>}
</Tooltip>

// Once, in the layout of the app.
<Messages close={texts.close} />

tell(texts.saved);
tell(texts.pageRemoved, { label: texts.undo, onClick: putBack });
```

The function draws the button, with `props` on it. Spread them, and leave their names to the part: `onFocus` of the app would take the place of the one in there.

- **`Popover`** opens at a click on its button. It closes at Escape, at another click on the button and at a click beside it, and it gives the focus back. The focus stays on the button when it opens, and Tab goes in. What is in it is rendered while it is closed too, so load what is heavy in `onToggle`. To close it from inside, give it an `id`, and a button in it that `id` as `popoverTarget`. Everything but `button` is for the box itself.
- **`Tooltip`** says a few words about a button. It shows half a second after a mouse gets there, and at once for the keyboard. It goes at Escape and at a click, and stays while the mouse is on its text. A screen reader reads it after the name of the button. When the button has only an icon and the text is its name, say `isName`, and leave out `aria-label`. `IconButton` does that. One tooltip shows at a time on the whole page, so a new one hides the other.
- **A tooltip does not show on a phone,** because a finger does not hover. VoiceOver and TalkBack still read it. So never put something in it that someone has to know: that stands on the page, or in a `Popover`, which opens at a tap. A button that is `disabled` shows it only under a mouse, because the keyboard cannot get there. One that is `busy` shows it to both.
- **`tell()`** shows a message, from anywhere in the page. It goes after 8 seconds, or later when it has more than 80 letters. It waits while the mouse or the focus is on it, and while the tab is not in front. One with a button stays until someone closes it or uses that button, and calls `onGone` of that button when it is gone, also when newer ones pushed it out. There are at most three, and then the oldest without a button goes first. A screen reader reads each once, and of two in the same moment only the last.
- **`Messages`** is where they appear. Everything outside an open `Dialog` is dead, so put one in each dialog too, as its last child. Then the dialog shows them while it is open, and the page does after that. Without it they stand behind the dialog, where nobody can use them.
- **A message is not the place for an error in a form.** That stands beside its field, or in `form.refusal`.
- **On a phone** the messages stand at the bottom, and at the top while the keyboard is open.
- **Near an edge** a popover and a tooltip go above their button when there is more room, and always stay inside the window. A long one scrolls.

A test finds a message by its text in the list, as in `page.getByRole('listitem').filter({ hasText: 'Saved.' })`. The same words stand in a `role="status"` that only a screen reader sees, so `getByText` alone finds two.

## Table, bars and time

```tsx
import { Bar, Bars } from '@vyoh/ui/bars';
import { RelativeTime } from '@vyoh/ui/relative-time';
import { SortHeading, Table } from '@vyoh/ui/table';
import { dates, en, size } from '@vyoh/server/dates';
import type { ReactNode } from 'react';

const { ago } = dates('Europe/Brussels', en);
// The address of the page is checked with the same names as the request to the server.
const link = (props: { className: string; children: ReactNode }, next: Sort) => (
  <Link {...props} to="." search={(now) => ({ ...now, sort: next, page: undefined })} />
);

<Table label={texts.projects}>
  <thead>
    <tr>
      <SortHeading by="name" sort={sort} link={link}>{texts.name}</SortHeading>
      <SortHeading by="live" sort={sort} link={link} descendingFirst>{texts.live}</SortHeading>
      <th scope="col" className="ui-number">{texts.memory}</th>
    </tr>
  </thead>
  <tbody>
    {projects.map(({ id, name, liveAt, used, limit }) => (
      <tr key={id}>
        <th scope="row">{name}</th>
        <td><RelativeTime at={liveAt} ago={ago} /></td>
        <td className="ui-number">
          {megabytes(used)}
          <Bar value={used} max={limit} />
        </td>
      </tr>
    ))}
  </tbody>
</Table>

<Bars
  label={texts.backups}
  bars={nights.map(({ day, bytes }) => ({
    label: day,
    value: bytes,
    text: bytes === null ? texts.failed : size(bytes, en),
    state: bytes === null ? 'danger' : undefined,
  }))}
/>
```

- **`Table`** is the browser's own `<table>` in a frame. Where it is too wide, as on a phone, the first column stays in view and the others scroll inside the frame, with a shade where there is more. Only then can the keyboard get to the frame. Words wrap before a table scrolls, so give a cell `white-space: nowrap` where that is ugly. A first column that stays in view takes less than half of the frame. The frame is as wide as its place. Where that follows from what is in it, as in a popover or an `auto` column of a grid, the frame takes 20rem, or less on a phone, so give it another width there with `className`. `className` and `style` are for the frame, and the rest is for the table.
- **The first cell of a row** is a `<th scope="row">`, which a screen reader says with each other cell. `ui-number` on a heading and its cells puts figures on the right, below each other.
- **`SortHeading`** draws a link, so an order can be sent to someone, and the back button undoes it. `sort` is as it stands in the address: `name` goes up and `-name` down. `next` is what a click asks for: this column, or the other direction when it is sorted by it already. A screen reader hears the direction with the heading. The table sorts nothing itself. When the list has a next page, the server has to do it, or only the rows that are there would be sorted.
- **`Bar`** is how much of a whole is used. It is 4 px high and as wide as its place. A screen reader passes over it, because the numbers belong beside it as text. When they are not there, give them as `label`.
- **`Bars`** is a row of values after each other, such as the backups of seven nights. The highest bar is 4rem high. `text` is the value in words. With `value: null` there is no bar, and `text` says why. `state` gives a bar a colour and a shape, `warning` a triangle and `danger` a cross, and what is wrong has to be in `text`. It is a list, so a screen reader reads each name with its text.
- **With more than eight bars** the words do not fit. Then only the first and the last name are there, and the highest value above a line at the top. A mouse gets the others by pointing at a bar, and a screen reader reads them all. A phone shows no more than that, so put what matters on the page too.
- **Bars are grey** and take another colour with `color`, or a class such as `text-brand`. A line over time is under "Lines over time", and values below zero are not for this.
- **`RelativeTime`** stays true while the page is open. It changes when its text does, looks at the clock once a minute at most in between, and does nothing in a tab that is not in front. `ago` is that of `@vyoh/server/dates`, or any function that gives a `text` and after how many milliseconds that `changesIn`. Make it once, outside the component, or it starts to wait again at each draw. To go by the clock of the server, give `ago` another `now` in there. The moment itself is in `dateTime`, and a `title` can say it to a mouse.

What each adds to the first visit is under "The parts in React".

## Lines over time

```tsx
import { Lines } from '@vyoh/ui/lines';
import { useMemo } from 'react';

const lines = useMemo(
  () => [{ values: memory.average, highest: memory.highest }] as const,
  [memory],
);
const marks = useMemo(
  () => deploys.map(({ at, text }) => ({ at: (at - from) / step, text })),
  [deploys, from, step],
);

<Lines
  label={texts.memoryOfHello} // "Memory of hello, the last 24 hours: 173 MB of 512, highest 181, one deploy"
  lines={lines}
  max={512}
  limit={limit} // { value: 512, text: '512 MB' }, made once
  first={firstMeasured}
  after={1}
  marks={marks}
  className="h-36"
/>;
```

- **Time is counted in steps** from the beginning of the first one, and the part knows no dates. Value `i` covers `i` to `i + 1` and is drawn in the middle of it. So a moment is at `(moment − from) / step`, and 2.5 is in the middle of the third step.
- **`values`** has one for each step, and `null` where nothing was measured. That is drawn as a grey gap, except before `first`, where there could be none yet, and during one of the `spans`. `highest` is the highest within each step, drawn as a pale part above the line. Without it a short peak is lost in the average.
- **`max` is what the whole height stands for.** Take the real limit where there is one, so that a quiet server looks quiet. What is higher is drawn at the top. `limit` draws a dashed line at a value, with its words.
- **Two lines at most,** each as long as the other and with a `name`. Their colours are `--chart-1` and `--chart-2`. Say on the page which is which, for instance with a dot in `bg-chart-1` beside its figure. The name also shows to a mouse at the end of the line.
- **`marks`** are moments, such as a deploy, and `spans` are what lasted, such as an outage. `text` shows only to a mouse, so put what matters on the page too. One that is newer than the values stands at the edge, and one from before the graph is left out.
- **`after`** leaves room behind the last value, for the step that is still going on. With `ahead` the first line goes on, dotted, to a value in the future.
- **A screen reader** gets one picture, and `label` is all that it says. So write the sentence that someone would say who looks at it: what it is, the last value, and what stands out.
- **It is 4.5rem high** and as wide as its place. A class such as `h-36` gives it another height. The lines come in once, in half a second, and at once for who asked for less movement.
- **It is only drawn again when what it gets is another list or object,** so keep each of them the same with `useMemo`, or make it outside the component. Another width draws nothing again, because CSS stretches the drawing. TanStack Query keeps a list the same when an answer brings the same numbers.

### One moment for all graphs

```tsx
import { Moments, MomentSlider, useKeptMoment, useMoment } from '@vyoh/ui/moment';
import { type MouseEvent, type RefObject, useRef } from 'react';

function Figure({ values }: { values: Values }) {
  const step = useMoment();
  return <span className="font-figures">{megabytes(values[step ?? values.length - 1])}</span>;
}
function BackToNow({ slider }: { slider: RefObject<HTMLInputElement | null> }) {
  const [kept, keep] = useKeptMoment();
  const back = (event: MouseEvent<HTMLButtonElement>) => {
    keep(null);
    // This button switches itself off, so someone with a keyboard needs another place.
    if (event.currentTarget.matches(':focus-visible')) slider.current?.focus();
  };
  return (
    <Button disabled={kept === null} onClick={back}>
      {texts.backToNow}
    </Button>
  );
}

const slider = useRef<HTMLInputElement>(null);

<Moments count={144} after={1} start={from / step}>
  <BackToNow slider={slider} />
  <MomentSlider
    ref={slider}
    aria-label={texts.moment}
    say={(step) => (step === null ? texts.now : timeOf(step))}
  />
  <Figure values={memory.average} />
  <Lines label={texts.memoryOfHello} lines={lines} max={512} after={1} />
  <Lines label={texts.disk} lines={disk} max={250} after={30} apart />
</Moments>;
```

- **`Moments`** goes around all graphs that share a moment, and around all views when someone can switch between them: the moment then stays. `count` is how many values each graph has, and `after` is the same as theirs. With another `count`, as for another period, it is now again. Two periods with as many values need another `key` too.
- **Pointing at a graph** is a look in passing, and a click or a finger keeps the moment. A finger that goes up or down scrolls the page. On a graph in a `summary`, a link, a button or a `label`, a click only does what it does there. The page can keep one for itself with `preventDefault()` in its own `onClick`.
- **`start`** is the number of the first step, counted from anywhere, such as its time divided by the length of a step. A part of a step does not count. With it, a moment that is kept stays the same time when new values come in, and goes back to now when it is no longer on the graphs.
- **`MomentSlider`** is the same for the keyboard and a screen reader, so there is always one. `say` gives the moment in words, and `null` is now, its last place. It takes a `ref`, for a button beside it that switches itself off. It stands above the graphs and has to be as wide as they are. It reaches 5 px beside them on both sides, so that its thumb stands above the line.
- **`useMoment()`** gives the step that the graphs show, or `null` for now. Only the component that calls it is drawn again, and no graph, so call it in one as small as a figure. `useKeptMoment()` gives what is kept, and what changes it.
- **`apart`** on a graph with days of its own keeps the shared moment off it.

What each adds to the first visit is under "The parts in React".

## The end of a long list

`ListEnd` stands below a list that comes in pages. It asks for the next page near the end, has a button for it, and says when it did not come. It takes what `useInfiniteQuery` gives, and loads nothing of TanStack Query itself.

```tsx
import { ListEnd } from '@vyoh/ui/list-end';

const list = useInfiniteQuery(pagesOf('/api/artifacts', artifactsSchema));

<ListEnd
  list={list}
  texts={{
    more: texts.showOlder,
    loading: texts.asking,
    failed: (error) => (error instanceof Refused ? error.message : texts.noAnswer),
    again: texts.tryAgain,
    end: texts.thatIsAll,
    added: (count, total) => `${count} more, ${total} in all`,
  }}
/>;
```

- **It loads by itself** when its place is less than 600 px below the window, and goes on until it is further away. In a box of its own that scrolls, it starts once it is in view. With `onlyByHand` it waits for a click. Take that when something stands below the list, such as a footer, which would move away each time that someone gets near it.
- **When a page did not come,** it says so, and asks again only at a click, or when the list itself was asked again and that worked. When only asking the list again failed, it says nothing, and the button is there. That also holds for the first page, so a list needs no other text for a first load that failed. While that is under way, `loading` stands there.
- **A list with a search or an order** needs a `key` on `ListEnd` that has them in it, such as `key={sort + q}`. Otherwise an error of the last list can show for a moment below the next one, and a screen reader can hear a wrong count.
- **The focus stays on the button** while rows come. The button goes with the last page, and the focus then goes to the place where it was.
- **A screen reader** hears that it is loading, and `added` when the rows are there. Put the total in it, because some read the same words only once.
- **`end`** stands below the last row, also when there was only one page. Leave it out where that says nothing. A list without rows gets no text here: the app says that it is empty.

## An answer that did not come

`NoAnswer` stands in the place of what `useQuery` asks for, until it is there. It says that it is under way, or that it did not come, with a button that asks again. For a list that comes in pages, `ListEnd` does this.

```tsx
import { NoAnswer } from '@vyoh/ui/no-answer';

const note = useQuery(from('/api/notes/12', noteSchema));
const heading = useRef<HTMLHeadingElement>(null);

<>
  <h1 ref={heading} tabIndex={-1}>
    {texts.note}
  </h1>
  {note.data ? (
    <Note note={note.data} />
  ) : (
    <NoAnswer
      query={note}
      focus={heading}
      texts={{
        loading: texts.asking,
        failed: (error) => (error instanceof Refused ? error.message : texts.noAnswer),
        again: texts.tryAgain,
      }}
    />
  )}
</>;
```

- **The error and the button stay** while it asks again. The query itself has no error then, so a page that goes by `isError` would jump.
- **The focus goes to `focus`** when the button goes, such as when the answer takes its place, unless someone went elsewhere meanwhile. Give it something that is there before and after, such as a heading, with `tabIndex={-1}`.
- **`failed` gets `null`** when someone comes back to the page while it is asked again, so it needs a text for that too.
- **Not for a query that is off,** or for an answer that can be empty: it would say that it is loading for ever.
- **Only while there is no data.** When asking again fails later, the page still shows what it had, and says so in its own way.

## Numbered pages

`Pages` stands below a list with numbered pages. It says which rows are there, and has a link to the page before and after, the first, the last, and those beside this one.

```tsx
import { Pages } from '@vyoh/ui/pages';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

// The schema of the route has `page` as a whole number from 1 on.
const { page = 1, sort, q } = Route.useSearch();
const list = useQuery({
  ...from('/api/pages', pagesSchema, { page, sort, q }),
  // The old rows stay until the new ones are there.
  placeholderData: keepPreviousData,
});

{
  list.data && (
    <Pages
      page={page}
      perPage={list.data.perPage}
      total={list.data.total}
      link={(props, page) => <Link {...props} to="." search={(now) => ({ ...now, page })} />}
      texts={{
        label: texts.pages,
        previous: texts.previous,
        next: texts.next,
        range: (from, to, total) => `${from} to ${to} of ${total}`,
      }}
    />
  );
}
```

- **The page stands in the address,** so back, a reload and a link that someone gets all come to the same one. When the order or the search changes, leave `page` out of the new address, or someone stays on page 5 of another list.
- **At the first and the last page** the link to the one before or after is only a quiet word. When someone with the keyboard gets there with it, the focus goes on to the number of that page.
- **The numbers run ahead of the rows** while the next page is under way. `list.isPlaceholderData` says that the rows are still the old ones, so make them paler with it.
- **Next stays where it is** while someone goes through the pages, because there are always seven places. Below 38rem of room there are three numbers, and the words of the two links become arrows. A screen reader still reads the words.
- **A page past the end,** as in an old link, has no rows. The app says so, and "previous" leads to the last page there is.
- **A screen reader** hears which rows are there after each click. The focus stays on the link, but for the ends.

### Which of the two

| The list                                                     | Take                                                             |
| ------------------------------------------------------------ | ---------------------------------------------------------------- |
| is a table that someone sorts or searches, and comes back to | numbered pages, with `numberedPageOf` of `@vyoh/server/database` |
| is read from new to old, such as a feed or a history         | `ListEnd`, with `pageOf`                                         |
| stays below about 100 rows                                   | neither: send all of it                                          |

Numbered pages say how much there is, and lead back to the same place. For that the server counts all rows, and skips those of the pages before. When something new comes on top, one row moves on to the next page, and someone who goes there sees it twice. With `ListEnd` nothing moves, a page far down is as fast as the first, and nobody knows how much is left. The README of `@vyoh/server` has the numbers.

## A form

`useForm` checks a form with the schema of its contract, sends it, and gives each field its error. The browser keeps what is typed, so nothing is drawn while someone types.

```tsx
import { useForm } from '@vyoh/ui/form';

const create = useMutation({
  mutationFn: (page: Page) => ask('/api/pages', madeSchema, { body: page }),
  meta: { changes: ['/api/pages'] },
});
const form = useForm(pageSchema, {
  texts: { unreadable: texts.unreadable, notSent: texts.notSent },
  send: create.mutateAsync,
  done: ({ id }) => navigate({ to: '/pages/$id', params: { id } }),
});

<form {...form.props}>
  {form.refusal && (
    <p role="alert" className="ui-error whitespace-pre-line">
      {form.refusal}
    </p>
  )}
  <Field label={texts.title} {...form.field('title')} />
  <Field label={texts.guest} {...form.field('guests.0.name')} />
  <Button type="submit" busy={form.isSending}>
    {texts.save}
  </Button>
</form>;
```

- **The schema** is any that follows Standard Schema, such as one of `zod/mini`. `send` gets what the schema made of the form. The server reads that with the same schema, so it has to be good for a second time.
- **The name of a field is its way in the schema.** One that is not there does not compile.
- **An error shows** when someone leaves a field that they changed, and in every field at a submit. From then on it goes as soon as the field is right. At a submit the first wrong field gets the focus, and the page goes there.
- **What the server refuses** stands beside its field until that changes. What belongs to no field is in `form.refusal`, a line for each. So is what is wrong with a hidden field. Put it inside the `<form>` with `role="alert"`. A screen reader then reads it, and the page goes there when no field is wrong. After a 404 or a 409 the page asks again for what `meta.changes` names. When the form stands in a row that then goes, its message goes too, so say it with `tell()` there.
- **When it was not sent,** `form.refusal` is `texts.notSent`, and everything is still there. It can have reached the server all the same, when only the answer was lost. So let the page make the `id` of a new thing, and the server add it once. An error that nobody meant goes to `window` too, where `reportErrors()` hears it. A request that the page itself stopped, with an `AbortController`, does not.
- **Letters in a number and half a date** get `texts.unreadable`. The browser gives both as empty, and an optional field would pass.
- **An empty field is left out,** but plain text is `''`. A checkbox is a yes or a no, a `<select multiple>` a list, and a file a `File`. A field that is disabled does not count. Several checkboxes need a name each, such as `tags.0` and `tags.1`, because with one name only the last counts.
- **A file goes on its own,** as in `ask(address, schema, { body: file })`. JSON has no place for it, and would send `{}`. What belongs to it, such as a title, can go in the same request, as a header: `headers: { 'page-title': encodeURIComponent(title) }`. Use a request of its own for the rest only when a thing without its file is fine, because the answer in between can get lost.
- **A file that was chosen can change on the disk.** Choosing it again then says nothing, because it has the same name. So empty the field at a click when its file was wrong, with `event.currentTarget.value = ''` in `onClick`. After a change Chrome and Safari cannot read the chosen file any more, and Firefox reads what it is by then (tried in Playwright's engines). So read it once, and check and send what was read.
- **What a script fills in** tells nobody, such as a file that was dropped on the page. The form then keeps its old error. So send both events after it:

  ```ts
  for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }));
  ```

- **Draw the form once its values are there.** A `defaultValue` that comes later counts as something that someone typed.
- **`form.isSending`** stays true until `send` and `done` are both done. Meanwhile nothing is sent a second time. `done` does not run when the form is gone by then.
- **Rows that come and go, and fields that depend on each other,** are not for this. Take TanStack Form there, for about 18 kB.

### Leaving with something that is not sent

The browser asks by itself when someone closes the tab, in its own words. Safari on an iPhone never asks. Inside the app, ask with the router, and in a dialog at Escape, with one question for both:

```tsx
function Leave({ open, stay, leave }: LeaveProps) {
  return (
    <Dialog title={texts.throwAway} open={open} onClose={stay}>
      <div className="ui-dialog-buttons">
        <Button variant="outline" onClick={stay}>
          {texts.keep}
        </Button>
        <Button variant="danger" onClick={leave}>
          {texts.throw}
        </Button>
      </div>
    </Dialog>
  );
}
```

**A form on a page.** Without `enableBeforeUnload: false` the router asks at every closed tab, also when nothing changed.

```tsx
const leaving = useBlocker({
  shouldBlockFn: form.isDirty,
  enableBeforeUnload: false,
  withResolver: true,
});

<Leave
  open={leaving.status === 'blocked'}
  stay={() => leaving.reset?.()}
  leave={() => leaving.proceed?.()}
/>;
```

**A form in a dialog.** Call `useForm` beside the dialog and not inside it. Each time the dialog opens, the form starts again, without its errors. `Leave` comes first in the code, so that it also closes first and the focus goes back to where it was.

```tsx
const close = () => (form.isDirty() ? setAsking(true) : setOpen(false));

<Leave
  open={isAsking}
  stay={() => setAsking(false)}
  leave={() => {
    setAsking(false);
    setOpen(false);
  }}
/>
<Dialog
  title={texts.newPage}
  open={isOpen}
  onClose={() => setOpen(false)}
  onCancel={(event) => {
    event.preventDefault();
    close();
  }}
>
  <form {...form.props}>
    …
    <Button variant="outline" onClick={close}>{texts.cancel}</Button>
  </form>
</Dialog>
```

## Without React

A page needs no React, no Tailwind, and no reset of the browser's own styles:

```html
<script src="mode.js"></script>
<link rel="stylesheet" href="tokens.css" />
<link rel="stylesheet" href="ui.css" />
<link rel="stylesheet" href="look.css" />
```

The script stands in the head, without `defer`. A page that is only dark has `data-mode="dark"` on `<html>`, and then no choice changes that. A part of a page can have a mode of its own in the same way.

```html
<button class="ui-button ui-button-primary" type="button">Save</button>

<div class="ui-field">
  <label class="ui-field-label" for="name">Name</label>
  <input class="ui-input" id="name" aria-invalid="true" aria-describedby="name-error" />
  <p class="ui-error" id="name-error">Fill in a name.</p>
</div>

<div class="ui-field">
  <label class="ui-field-label" for="audience">Who may see it</label>
  <select class="ui-input ui-select" id="audience">
    <option>Only me</option>
    <option>Everyone</option>
  </select>
</div>

<div class="ui-field">
  <label class="ui-check">
    <input class="ui-checkbox" type="checkbox" /><span>Keep a copy every night</span>
  </label>
</div>

<button class="ui-button ui-button-danger" type="button" id="opener">Delete hello…</button>
<dialog class="ui-dialog" aria-labelledby="delete">
  <h2 class="ui-dialog-title" id="delete">Delete hello?</h2>
  <p>Its page goes offline at once.</p>
  <form class="ui-dialog-buttons" method="dialog">
    <button class="ui-button ui-button-outline" type="submit">Keep it</button>
    <button class="ui-button ui-button-danger" type="submit" value="delete">Delete it</button>
  </form>
</dialog>

<details class="ui-disclosure">
  <summary>hello, 2 minutes ago</summary>
  <div class="ui-disclosure-body">What is in the row.</div>
</details>

<fieldset class="ui-mode-switch ui-choice-icons" aria-label="Light or dark">
  <label title="System">
    <input type="radio" name="mode" value="system" checked />
    <span><svg class="ui-icon" …>…</svg><span>System</span></span>
  </label>
  <!-- And the same for `light` and `dark`, without `checked`. -->
</fieldset>

<fieldset class="ui-choice" aria-label="Period">
  <label><input type="radio" name="period" value="day" checked /><span>Day</span></label>
  <label><input type="radio" name="period" value="week" /><span>Week</span></label>
</fieldset>
```

- **Button:** `ui-button` with `ui-button-primary`, `ui-button-outline`, `ui-button-quiet` or `ui-button-danger`, also on a link. One with only an icon gets `ui-button-icon` too, and an `aria-label`. While it is busy it has `aria-disabled="true"` and not `disabled`, so it keeps the focus. The page then has to ignore the click itself.
- **Icon:** `ui-icon` on an `<svg>`, as under "Icons".
- **Field:** `ui-input` is for an `input` with text and for a `textarea`. `aria-invalid="true"` gives it the edge of an error. `ui-hint` is for help below it, and `ui-error` for what is wrong. The page names both in `aria-describedby`.
- **A file:** `ui-input` on an `<input type="file">`.
- **Select:** `ui-select` beside `ui-input`.
- **Checkbox:** the words stand in the same `ui-check` as the box, so that a click on them counts. Help or an error comes after it, in the `ui-field`.
- **Dialog:** a script of the page opens it with `showModal()`, because only then does the browser keep the focus inside. `ui-dialog-buttons` puts the buttons in a row on the right, in a page with React too.
- **Popover, tooltip and message:** `ui-popover`, `ui-tooltip`, and `ui-message` for each `<li>` in an `<ol class="ui-messages">`, all on elements with the attribute `popover`. A script of the page has to give the first two their place. Without one they stand where they are in the page.
- **Table:** `ui-table` on the `<table>`, in a `ui-table-frame`. A frame that scrolls needs `tabindex="0"`, `role="group"` and a name, and with the `tabindex` its first column stays in view. A link that sorts is a `ui-sort` in a `<th>`, which has `aria-sort` when the table is sorted by it.
- **Bars:** `ui-bar` with its part of the whole in `--share`, from 0 to 1. For a row, each `<li>` in a `<ul class="ui-bars" role="list">` has a `ui-bars-label`, and a `ui-bars-room` with a `ui-bars-text` and a `ui-bars-bar`. Its `--share` is that of the highest one. `ui-bars-warning` and `ui-bars-danger` are the colours, and the shape is an `<svg>` before the text. `page/index.html` has an example.
- **For a screen reader only:** `ui-only-read`.
- **A choice:** `ui-choice`, with a word in each. `ui-mode-switch` alone is an older name for it, and looks the same.
- **The focus ring of a choice and of the switch:** the page sets `data-keys` on the `<fieldset>` at a key and takes it away at a click. Without it, the ring is gone in Safari after an arrow key.

  ```js
  group.addEventListener('keydown', () => group.setAttribute('data-keys', ''));
  group.addEventListener('pointerdown', () => group.removeAttribute('data-keys'));
  ```

- **The switch:** `ui-choice-icons` beside `ui-mode-switch`, with `monitorIcon`, `sunIcon` and `moonIcon` and the three words as they are here. `System` has `checked` in the HTML, or the switch grows once the script chooses. `page/index.html` has all of it. The page writes the cookie itself, with the same domain as in `mode.js`. With another one it would be a second cookie.
- **On a phone,** every part is 44 px high, whatever the look says. A field has text of at least 16 px there, because an iPhone zooms in on smaller text.
- **Who asked for less movement gets none.** A look cannot change that.

A project that wants a part to look different writes a rule on its class. The classes here are in a layer (`@layer components`), so any rule outside a layer wins, and a class of Tailwind too.

## The looks

| Look       | Modes     | What it is                                                                       |
| ---------- | --------- | -------------------------------------------------------------------------------- |
| `neutral`  | both      | grey, with the font of the system. What a project has when nobody chooses        |
| `platform` | both      | sign-in, the gate and the console. Not for another project                       |
| `ebb`      | both      | the sea at dusk: slow and wide, with a serif for headings and buttons like pills |
| `nightjar` | both      | letters of one width, square and close together, for lists and figures           |
| `lantern`  | dark only | one lamp in a dark room, with amber buttons                                      |
| `polder`   | both      | fields with straight edges behind white blocks, and one clear blue               |
| `verso`    | both      | pink and burgundy, with letters as thick as on the back of a book                |
| `kitchen`  | both      | cream and blue, round, with the largest text                                     |
| `sounding` | both      | a sea chart, with narrow letters and columns that line up                        |
| `slate`    | both      | layers of stone, half dark by day too, with pale cards                           |

`sounding` and `slate` are for pages with many numbers, for daily use.

**A bar that stays in view** needs a card of its own in a look with a `--ground`. On the plain background it is a box in another colour.

Each but `neutral` has a brief beside it, such as `looks/ebb.md`, with for whom it is and what it should not look like.

**A project copies a look, and does not import it.** `pnpm create @vyoh` asks which one, and makes the copy. It does not offer `platform`. For a project that is there already, copy the file to `src/web/look.css` and the brief to `docs/look.md`, and change both from there. A release then never changes how the project looks. An import would also hide `--only-mode` from the plugin, so a page in Lantern would not be held in dark. Only the fonts stay in the package, so change their addresses in the copy:

```css
src: url("@vyoh/ui/looks/fonts/hanken-grotesk-latin-wght-normal.woff2") format("woff2");
```

The rules for a new look in this folder are in [`docs/design-system.md`](https://github.com/sergeantjonas/platform/blob/main/docs/design-system.md#a-look-in-the-package).

## The check of a look

A test opens a page that has the look, and asks what is wrong with it:

```ts
import { checkLook } from '@vyoh/ui/test';

test('has a look that everyone can read', async ({ page }) => {
  await page.goto('/');
  expect(await checkLook(page)).toEqual([]);
});
```

The check sets the page to light and to dark for a moment, and puts it back. Each problem is a sentence that names the token, such as ``In dark, `--input` on `--card` is 2.41 to 1. The edge of a field needs 3.`` A token that the look does not write itself, such as `--primary-hover`, follows from others in `tokens.css`. The look can give it a value of its own.

- **What it measures:** all text, the edge of a field and of a ticked checkbox (`--checkbox-edge`), the focus ring, a line or a mark in `--brand`, and the lines of a graph, on the background, a card and a popover, in light and dark. The text of a tooltip is measured on its own ground, and that of a button on the button, also under the pointer and while it is pressed. The list is at the top of the file. A colour that is see-through is first laid over what is under it. A colour that only some screens can show is measured as the other screens show it.
- **The two lines of a graph** also have to be far enough apart, because two colours with a good contrast can still look the same. The check takes their distance in OKLab, times 100. It has to be 15, and 8 as someone with protanopia or deuteranopia sees them, the two common kinds of colour blindness. `--chart-1` and `--chart-2` have a value in `tokens.css`, so a look only gives them when it wants others, or when its light ground is darker than ours: on that of `looks/platform.css` the second one has 3.5 to 1.
- **What it leaves out:** `--border`, because it is only decoration, and the names for components copied from shadcn that no part here uses, such as `--card-foreground`.
- **A look with a `--ground`:** the check takes a picture of the ground, as large as the window of the test, and measures at its worst spot. Run it at the size of a phone too, because gradients can overlap there. The picture takes about 0.1 seconds for each mode, and 0.6 for one with as many colours as a photo.
- **A look with one mode** writes `--only-mode: dark` and the reason in `--only-mode-because`. Only that mode is measured, so the page has to have `data-mode="dark"` on `<html>`.
- **The value for dark comes from `light-dark()`,** and not from a media query or a selector. Vite 8 rewrites `light-dark()` for old browsers by default, and the check fails on that too.

## Working on it

```sh
pnpm --filter @vyoh/ui run page     # opens the test page, with a switch for the look and the mode
pnpm --filter @vyoh/ui run project  # opens the small project, with the parts in React
pnpm --filter @vyoh/ui run verify   # the tests, in the engines of Chrome, Safari and Firefox
```

The small project is in `tests/project`. Before the tests, `tests/project.ts` copies it to a folder outside this repo, installs this package there as npm would send it, and builds its page with the looks `platform` and `neutral`, with one that is only dark, and once without the plugin. A second page in it is drawn by a server.

Playwright's engine of Safari does not have the styles that Safari on an iPhone brings along, such as a width and a height of 16 px for a radio button. A test adds that one. Look at a new part on a simulated iPhone as well.

### Pictures

The pipeline takes a picture of each part and compares it with the one that was approved, in `tests/pictures`. One pixel that differs makes the job `ui pictures` red. A picture shows a part in all its states, in light and in dark. For the looks `platform` and `neutral` there is one with a mouse, in the engine of Chrome, and one with a finger, in the engine of Safari. The other looks have only the check, because each would add 44 pictures. Two more show the classes on a page without React, Tailwind and a reset, as the sign-in page has them.

When a part looks different:

1. **Look.** The summary of the run on GitHub links to a page with each picture as it was, as it is now, and where they differ. When something moved, also a few pixels at the round corners below it can be red: Chrome draws those a little differently in another place.
2. **If it is right, approve it.** On the laptop, with the same commit checked out:

   ```sh
   pnpm --filter @vyoh/ui run approve
   ```

   It fetches the new pictures of that run and commits them. Push that commit, and the pipeline is green. It needs `gh`, signed in to GitHub.

- **Only GitHub's machines compare.** A Mac draws letters and edges in another way, so on a laptop the tests open the sheets and compare nothing. To see them there, run `project` and open `/?sheets`. Under the pointer, pressed and with the focus look as at rest there, because only the tests hold a part in such a state.
- **A new part gets a sheet** at the end of `tests/project/src/sheets.tsx`, where it moves no other one, and its name in `tests/pictures.spec.ts`. The list of a select can be open in one place only, so it has a picture of its own. A class of `ui.css` that is on no sheet fails. The first pictures come from the pipeline too: that run is red, and `approve` takes them over.
- **A part that is gone** leaves its pictures behind. A test names them, and you delete them yourself.
- **Red without a change of ours** can come from a new version of Playwright, or of the libraries of Ubuntu that draw the letters for Safari's engine. Someone then has to look and approve. Ten machines with four kinds of processor made the same pictures to the last byte (2026-12-28), so the machine itself is not a reason.
- **The look with the font of the system** gets our own font in its pictures, because that font is another one on each machine.

### Sizes

Each part has a limit in `tests/sizes.spec.ts`. One above it makes the pipeline red, and `verify` on the laptop too. There a part is weighed on its own, so it is a little more than what it adds to a page: about 180 bytes for the button, where a page grows by 120. The room is a quarter. One more prop on the button takes about 10 bytes and fits. With a small library, `class-variance-authority`, it would be about 600 and not fit. A new export of the package fails until it has a limit. The icons have one for a small app with ten of them, which fails when the whole set comes along.

### Drawn on a server

Each part has to survive a page that the server draws and the browser takes over. In production React repairs what differs without a word, or leaves it wrong. So `tests/server.spec.ts` does it with React for development, in the engines of Chrome, Safari and Firefox, and any warning fails it. Two parts that are wrong on purpose have to be found. A new part goes in `tests/project/src/parts.tsx`: an export of the package that is not there fails.

React's strict mode is on there, which takes each part off the page once and puts it back. A dialog is tried in it too.

### The rest

The fonts in `looks/fonts` are from `@fontsource-variable/hanken-grotesk` and `@fontsource-variable/jetbrains-mono`, both 6.0.0, `@fontsource-variable/bricolage-grotesque` 5.3.2, `@fontsource-variable/archivo` 5.3.1, `@fontsource-variable/archivo-narrow` 6.0.1 and `@fontsource/newsreader` 6.0.2, with only the Latin letters. Of Newsreader there is one thickness, 500, because all of them together are 55 kB and not 25. Another letter, such as the Ł in a name, comes from a font of the system. Until a font is there, one of the system stands in for it, set to its width and height, so that text hardly moves. Only JetBrains Mono in `platform` and `sounding`, for figures, has none. Their licenses are beside them.

The build writes two files that are not in git, with `scripts/icons.ts`: `src/icons.ts`, from the version of `lucide-static` in `package.json`, and `LICENSE`, with the licenses of the icons and the fonts. `tests/icons.spec.ts` draws each icon beside the original, and fails when more than 16 of the 9,216 pixels differ. Lucide sometimes renames an icon. So before a release, run this after a build, from the root of the repo. It prints the names that are on npm and gone here, for the text of the release. With an error of `curl` it has compared nothing:

```sh
diff <(curl -fsSL https://unpkg.com/@vyoh/ui/dist/icons.d.ts | grep -o '[A-Za-z0-9]*Icon:') <(grep -o '[A-Za-z0-9]*Icon:' packages/ui/dist/icons.d.ts) | grep '^<'
```
