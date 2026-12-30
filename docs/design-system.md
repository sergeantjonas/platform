# Design system

**Status:** Done. Agreed on 2026-12-27, and its seven build steps were finished on 2026-12-29. The tokens, ten looks, the parts as CSS and in React, the plugin for Vite and the check of a look are in [`packages/ui`](../packages/ui), and the pipeline guards how the parts look and how large they are. The package is on npm since 2026-12-28, and in the releases of the others from 0.7.1 on. The sign-in page uses its CSS. A new project starts with it since 0.8.0, and `hello` is the first one that runs on it. All its parts but the menu are there since 0.10.0. [`ui.vyoh.gg`](https://ui.vyoh.gg) shows each of them in every look.

Projects share how a button, a field or a dialog behaves, and each project has a look of its own, in light and in dark. A look is one small file of plain CSS. The shared parts are a package, `@vyoh/ui`, which every project gets updates of. The sign-in page of Keycloak uses the same files without React, and takes on the look of the project that someone comes from.

How a project is made is in [`starter.md`](starter.md), and how new versions reach it in [`updates.md`](updates.md). The plan for sign-in is in [`sign-in.md`](sign-in.md), and the one for pulse in [`pulse.md`](pulse.md). All trials ran on 2026-12-27, in the engines of Chrome, Safari and Firefox, and are not in this repo.

## What is shared

| Shared | A project's own |
|---|---|
| names of the tokens | their values: colours, fonts, corners, depth, density, labels, movement |
| parts with behaviour: button, field, select, checkbox, dialog, rows that open, tooltip, popover, message, table, bars, lines over time, a choice that stays in view, a time that stays true, the end of a long list, numbered pages, and later a menu | cards, headings, strips of figures, navigation, and the layout |
| the rules that no look may break | everything above those rules |

A part is shared when it has rules for the keyboard, the focus or a screen reader. In vyoh.gg and Engram those parts behave the same, while their cards and rows have only the idea in common.

**When a look needs more than the tokens can say,** a project takes three steps, in this order:

1. A token.
2. A CSS rule on the class of the shared part, in the project's own styles and not in its look file.
3. A part of its own, on the same base.

A rule that a third project writes too becomes a token. Two looks that were made to break the parts, a newspaper and a loud one, each needed four CSS rules. A look that needs another structure, such as a dialog that slides up from the bottom, takes the third step.

## The tokens

A token is a CSS variable with a name for its job. There are two layers.

**15 values that every look gives:** `background`, `card`, `popover`, `foreground`, `muted-foreground`, `border`, `input`, `primary`, `primary-foreground`, `ring`, `destructive`, `warning`, `success`, `font-sans` and `radius`. Colours have a value for light and one for dark, on one line:

```css
--card: light-dark(#eff1f5, #19191c);
```

**About 30 that follow from those,** until a look replaces one. Examples are the colour of a button under the pointer, the font of figures, the style of a label, the height of a button, the ground behind the page, and how something appears. `brand` is the accent of a look when its buttons have another colour, as in vyoh.gg.

**The names are those of shadcn,** with new ones only where it has none. A component copied from shadcn then takes on the look of a project. This was tried with its `badge`. Its names `secondary`, `muted` and `accent` follow from ours.

**Tailwind** gets the names from one shared file, so `bg-card` works in every project, and `dark:` follows the system, a choice by hand, and a part of a page with its own mode.

**Vite needs one setting.** Without it, Vite 8 rewrites `light-dark()` for old browsers, and a part of a page can no longer have its own mode. A small plugin in `@vyoh/ui` sets it. The check of a look fails on a page that was built without it.

## A look

A project has one look, in `src/web/look.css`. The file is the project's own, also when it starts as a copy of a look in the package. A visitor cannot choose another look, except on the public page of the design system.

**The floor,** which no look goes below:

- Text has a contrast of 4.5 to 1. The edge of a field, the focus ring, and a line or a mark in `brand` have 3 to 1. This also holds under the pointer and while a button is pressed. A button that is busy may be paler.
- Quiet text is a colour of its own, never made see-through. In vyoh.gg, text at 60% drops to 3.36 to 1.
- On a phone, what can be touched is 44 px high. The text in a field is at least 16 px there, because an iPhone zooms in on smaller text.
- A state is also a word or a shape.
- Who asked for less movement gets none.

**Which pairs are measured** is one list in `@vyoh/ui`. It has 49 pairs of a colour and its ground, such as `muted-foreground` on `popover`, `primary-foreground` on the button under the pointer, and `input` on `card`. All text, the edge of a field, the focus ring, `brand` and the two lines of a graph are measured on the background, a card and a popover. The text of a tooltip is measured on its own ground. The text of a button counts once for each state, and is measured on all three when the button is see-through. The list leaves out `border`, which is only decoration, and the names that no shared part uses.

**The two lines of a graph,** `chart-1` and `chart-2`, also have to be far enough apart, because contrast says nothing about that. Ours are nearly as light as each other. Their distance in OKLab, times 100, has to be at least 15, and at least 8 as people with the two common kinds of colour blindness see them (after Machado and others, 2009). Ours have 25 and 14 in light, and 22 and 11 in dark. Every third colour that was tried came too near one of these two, so a graph has two lines at most.

**A look with a picture behind the page** has to hold at the worst spot of that picture, for everything that stands right on the page or on a see-through card. The check takes the picture as large as the window of the test.

**Every look has light and dark.** A look with only one says so in its file, with the reason:

```css
--only-mode: dark;
--only-mode-because: "The posters are the only bright thing.";
```

The build of the project, the sign-in page and the check of a look all read it there. The check measures only that mode, and fails when the page is not held in it. A look whose background is the same in light and dark has one mode too, and fails until it says so. Engram will be such a look.

**A new project starts with a look that `create` asks for:** neutral when nobody chooses, or one of the eight in the package. The brief in `docs/look.md` is answered before the first screen. With neutral it is empty, and any other look brings its own answers, to change to those of the project. These are its questions:

1. For whom is it, and where do they use it?
2. Which three words describe the feeling?
3. What is the only thing that may stand out?
4. Dense or airy?
5. Which fonts, and for what?
6. What should it not look like?

### A look in the package

Besides neutral and the look of the platform's own pages, the package has eight looks that a project can start from: Ebb, Nightjar, Lantern, Polder, Verso, Kitchen, Sounding and Slate. The owner chose them on 2026-12-30. The last two are for pages with many numbers, for daily use. `pnpm create @vyoh` offers them beside neutral, and not the look of the platform. What each one is, and how to copy it by hand, is in the [README of `@vyoh/ui`](../packages/ui/README.md#the-looks).

**A project copies a look, and does not import it.** A release then cannot change how the project looks. The plugin for Vite and the copier of the sign-in page also read `src/web/look.css` itself. With an import, the page of a dark look is not held in dark, and the copier refuses the file. The copier does not take a copy of these eight yet either: it refuses a stand-in font, and does not know all their fonts. That comes with the first project in one of them that uses the shared sign-in.

A look in the package keeps to six rules:

1. **It has only values in `:root`,** and its fonts. The copier of the sign-in page refuses any other rule. A test holds this one.
2. **The heights in a ground are in heights of the window or in `rem`,** and not in shares of the page. On a long page a gradient would otherwise look flat, or a field in it would have no end. A width can be a share.
3. **All colours of a ground are within the first window,** because the check takes a picture of one window and does not see what comes below it.
4. **Cards are not see-through in a look with a ground.** The first column of a table that scrolls lies on the plain background, and would be a strip in another colour.
5. **The colours of late and broken stay away from the button, the lines of a graph and the focus ring.** The check does not measure this.
6. **Each font has a stand-in,** as wide and as high, so that text hardly moves when the font arrives. A font that is much wider in bold has one for thin and one for bold letters. JetBrains Mono needs none where only figures have it, as in Platform and Sounding.

## The look of the platform's own pages

Sign-in, the gate and the console share one look. The gate is the program that lets only the owner through to private projects. Its form is that of the trial "Ink": the font Hanken Grotesk, figures in JetBrains Mono, small corners, and little movement. Its colours for light are those of Catppuccin Latte, a theme for code editors. In dark, only the colours of the states and of the focus ring are Catppuccin's, from its Mocha. The ground is grey there, and the button has the same strong purple as in light.

In light, 7 of its 12 colours missed the floor. They kept their hue and became darker. The colours of a button under the pointer and while pressed are our own. The lowest contrast of text is now 4.8 to 1 in light and 4.9 in dark. The colours are copied once and do not follow new versions of Catppuccin.

Grafana and `status.vyoh.gg` keep their own look.

Late and broken have to stand out on these pages, so the accent stays away from their yellow and red, and from the green of fine. The strong purple is also less bright than the pale one of Mocha, which was tried first, on Mocha's blue-purple ground.

## The package

`@vyoh/ui` lives in `packages/ui` of `platform`, has the version number of the other packages, and is released with them. A project lists it in `devDependencies`, because Vite bundles what comes from it. `verify` refuses another version than that of `@vyoh/platform`.

| Part | Holds |
|---|---|
| `tokens.css` | the values that follow from the 15 |
| `ui.css` | the shared parts, as classes |
| `mode.js` | the script for light and dark |
| `tailwind.css` | `tokens.css` and `ui.css`, and the names for Tailwind |
| `looks/neutral.css` | the look of a project when nobody chooses |
| `looks/platform.css` | the look of the platform's own pages, with its two fonts and their licenses, and its brief beside it |
| `looks/*.css` | eight looks that a project can start from, with their fonts, licenses and briefs |
| `icon`, `icon-button` | draws one of the icons, and a button with only an icon, in React |
| `icons` | every icon of Lucide as one string, for pages with and without React. A build keeps only the ones that a page imports |
| `vite` | the plugin: it puts `mode.js` in the page, holds the page in the mode of a look with only one, has the setting for Vite, and writes `/licenses.txt` with the licenses of all that is in the page |
| `button`, `field`, `select`, `checkbox`, `dialog`, `disclosure`, `mode-switch` | the parts in React. `field` has a line of text and a larger one, and `disclosure` is for rows that open |
| `tooltip`, `popover`, `message` | what appears above the page, in React |
| `table`, `bars`, `relative-time` | a table that sorts, bars, and how long ago something was, in React |
| `lines`, `moment` | one or two lines over time, and the moment that all graphs on a page share, in React |
| `choice` | one out of a few that stay in view, such as a period, in React |
| `list-end` | what stands below a list that comes in pages: a button, loading near the end, and what did not come |
| `no-answer` | what stands in the place of an answer that is under way or did not come, with a button that asks again |
| `pages` | the links to the numbered pages of a list |
| `form` | the hook that checks a form with the schema of its contract, sends it, and gives each field its error |
| `test` | the check of a look, for the page tests of a project |

**The parts are styled with plain CSS classes** that read only tokens. Keycloak can pass a class name to a page and nothing else, so a variant is a class too: `ui-button ui-button-primary`. A class of Tailwind in a project wins over them.

**The browser's own elements come first.** Button, field, select, checkbox, dialog, rows that open, tooltip, popover and message are built on those. In a small project the button adds 0.12 kB to the first script of the page, compressed, the rows 0.07, the switch for light and dark 0.8, the dialog 0.29, and field, select and checkbox 0.75 together. The CSS of all parts together adds 4.3 kB to its styles. It stays one file: the sign-in page would save about 2 kB of its 50 without the parts that it does not use.

**The open list of a select** has our look in Chrome from 135 on, and in Safari from 27 on. Firefox and older versions show the list of the system, below a field that looks the same everywhere. A select of Base UI has its look in every browser, for 43 kB.

**A part has no words of its own.** The app gives them, also for an error, so that a page can be in any language. Only the switch for light and dark has words of its own, in English.

**Icons are those of Lucide,** as strings, because one string works in React, in the HTML of a server and in a script. Ten of them add 0.4 kB, where `lucide-react` adds 1.9 (measured on 2026-12-29). An icon is as large as the text beside it, has its colour, and is about as thick as its letters. That thickness is a token, `--icon-line`, because a look can have thin or bold letters. An icon is always hidden from a screen reader, so the word beside it or the name of the button has to say what it is. A button with only an icon asks for that name, and shows it as its tooltip.

**The switch for light and dark has three icons, and the word of the chosen one.** A screen for "system" does not explain itself, and a phone shows no tooltip, so whoever chooses it reads there what it is. It is as wide with each choice, so nothing beside it moves.

**A form is a small helper of our own,** on the browser's own form and the schema of the contract. It adds 1.3 kB, where TanStack Form is 18.2 and React Hook Form 17.6 (measured on 2026-12-28). The browser keeps what is typed, so typing draws nothing. It has no lists of rows that come and go, and no fields that depend on each other. A project that needs those takes TanStack Form. With something that is not sent, the browser asks when the tab closes. For leaving the page and for Escape in a dialog, the app asks, with code from the README.

**Every part survives a page that a server draws.** The tests draw each one on a server and let a browser take it over, and any warning of React fails them.

**Tooltip, popover and message are on the browser's `popover`,** which every supported browser has. It puts them above everything else, and it closes a popover at Escape and at a click beside it. The three add 1.8 kB together. Their place comes from a small script, because placing them with CSS alone works in all browsers only since 2026-12-08, which is too new. Three things that someone could count on are not there: an arrow, tooltips that show at once after the first one, and a key that jumps to a message.

- **A tooltip does not show on a phone,** where nothing hovers. A screen reader reads it there too. It is never the only place for something that matters.
- **A message goes after 8 seconds,** and one with something to do, such as "Undo", stays until someone closes it. In an open dialog the dialog shows the messages, because all that is outside it is dead.

**Table, bars and time are small parts of our own.** They add 0.91 kB together. A library for tables is 36 kB, and one for charts 195.

- **A table** is the browser's own, in a frame. On a phone the first column stays in view and the others scroll. A heading that sorts is a link, so the order is in the address, and `aria-sort` says it to a screen reader. The page or the server sorts, and not the table.
- **Bars** show how much of a whole is used, or a few values after each other. The values stand there as text, so who does not see the bars or their colours reads the same. A bar that is late or broken has a shape too. Values below zero wait for a page that needs them.
- **A time,** such as "2 hours ago", changes when its text does and stands still in a hidden tab. It gets the words and the rule from the app, because the package needs nothing of `@vyoh/server`. A page from a server first shows what the server wrote.

**Lines over time** are a drawing of our own too, for the graphs of the console. They add 1.03 kB. The drawing is counted in steps of time and stretched by CSS, so nothing is measured in the browser and a server can draw it. Where nothing was measured there is a grey gap, and not a line that guesses. A screen reader gets one sentence for each graph.

**All graphs on a page can share one moment,** for 0.91 kB. Pointing at one moves a line on each of them, and a click, a finger or a slider keeps it. The line is one CSS variable, so no graph is drawn again. With 41 graphs of 360 points, drawing them all takes about 20 ms and moving the moment 1 to 4. In Chrome on a laptop that was made 6 times slower it is 35 and 6 (2026-12-29). A real phone was not measured.

**The end of a long list** asks for the next page when someone gets near it, and has a button for it too. It adds 0.95 kB. The part takes what TanStack Query gives and does not import it. An app turns loading by itself off when something stands below the list, because a footer would otherwise move away each time.

**Numbered pages** are the other way, for a table that someone searches and comes back to. They are links with the number in the address, and add 0.66 kB. On a phone the first, the last and the open page stay. When to take which is in the [README of the package](../packages/ui/README.md#which-of-the-two).

**A menu will be on Base UI,** a library for behaviour without a look, because of its arrow keys and its letters that jump. It is about 45 kB, and comes in with the first menu.

**What is not shared** can be copied from shadcn into a project, and is the project's own from then on.

**The oldest browsers** that show the colours are Safari 17.5, Chrome 123 and Firefox 128, all from 2024. An older one shows no colours: a field has no edge and a button no ground. The sign-in page therefore has the light values once more, for those browsers. What is in a row that opens moves in all browsers only from the autumn of 2025 on, and stands still in one that is too old for it.

## Light and dark

A page follows the system until someone chooses. The switch has three choices: system, light and dark. The template has it at the top of its first page, since a second project wanted it (2026-12-29). A project that starts with a look with one mode does not get the switch.

**The choice counts for every site under `vyoh.gg`.** It is in one cookie, `vyoh-mode`, with only the word `light` or `dark`. A page accepts no other value. The cookie lasts a year, goes over https only, and has `SameSite=Lax`. On another domain or on the laptop, it belongs to that address only.

**Nothing flashes.** A script in the head, 0.2 kB compressed, reads the cookie before anything is drawn, and sets `data-mode` on the page. With a light system and dark chosen by hand, the first frame was dark. Without the script it was light. The Vite plugin adds the script at each build, so a repair reaches every project. There is one source for it, which the sign-in page uses too. It leaves a mode that the page has already, which is how a look with one mode wins.

**On a page rendered on the server** the same script works. `<html>` then needs `suppressHydrationWarning`, because React otherwise warns about the attribute.

**Safari may delete the cookie** after seven days without a visit to any of the sites. The page then follows the system again. The script writes the cookie again on every visit, in case Safari also counts from the day it was written. That is not clear from its documentation.

## Sign-in in the look of the project

vyoh.gg shows only dark. Without this part, someone with a light system would go from its black page to a pale one with a purple button.

Keycloak keeps the name of the project in the address while someone signs in. A script in the head looks it up in a list that is made with the image, and picks the look. The form and the address `id.vyoh.gg` stay the same for everyone, and the name of the project stands above the form. This was tried with a real Keycloak 26.8.4 and three looks. Each held on the first page, after a wrong password, on an expired page and on an error.

Keycloak can also give each project a theme of its own. That was not chosen, because it needs a folder and a setting at Keycloak for every project.

- **A project without a look file there** gets the look of the platform's own pages, and "vyoh.gg" stands above its form, because the page only knows the names of projects with a file. So do all private projects behind a gate, because each gate is one client at Keycloak.
- **A look with only one mode** wins over the visitor's choice, as it does in the project.

**A command copies the look** from a project into `keycloak/looks/`, and binds it to the name that the project has at Keycloak, `project-<name>`. The look then travels with Keycloak's image. The sign-in page loads nothing from a project, so a project that is taken over cannot change the page where passwords are typed.

**The copy takes over only what is on a list,** because CSS that can select a field could read the name that someone typed, hide an error, or add text:

- **Names:** only our tokens, on `:root`. Those that the page does not use stay out, among them all for movement. `@import` and every other rule are refused.
- **Values:** nothing that can load something, no `<`, and every bracket and quote closed. Sizes have a lowest and a highest value.
- **Colours:** text, edges and buttons cannot be see-through, also not by way of another token.
- **Fonts:** only by name, from the packages of Fontsource that `platform` has pinned. A font file from a project is never copied, because nobody can read it in a review. Each font gets a name of its own per look, so one look cannot replace the font of another. A font token may name only those fonts and the general words, such as `sans-serif`. A font of symbols on someone's own computer would otherwise make the page unreadable. A look with more than 60 kB of fonts is refused.
- **The name of the project** follows the rule of the project file.

The part that does this is [`keycloak/scripts/lib/look.ts`](../keycloak/scripts/lib/look.ts); step 8 of sign-in adds the command around it. It reads the look with a CSS parser and writes a new file from what it understood. A first version with search patterns refused 13 attempts, and then let others through in the review, such as a font address with a quote in it. Those attempts are tests now.

**The pipeline of `platform` checks each copied look again,** on the sign-in page itself: the contrast of each pair, and axe. A pull request there waits for us, and that is the real lock.

vyoh.gg keeps its picture of colours, because the ground behind the page is a token. Its glass stays out: the page has no card. A rule that a project wrote on a shared class does not come along. Its sign-in page then has the usual shape of a field, in the project's colours.

**Keycloak also tells the browser** to load styles, fonts and pictures, and to make connections, only from `id.vyoh.gg`. The tests try this second lock with a look that the copy would refuse, in the engines of Chrome and Safari.

A changed look needs that command again, and then a new image and a restart of Keycloak. Until then the sign-in page shows the old look, and no check says so.

The first version has only the look of the platform's own pages. A project adds its file when it starts to use the shared sign-in.

## How it is guarded

| Check | Where | What it stops |
|---|---|---|
| The look file | the page tests of each project, in `verify`, like axe. `verify` fails when a project has a look file or uses `@vyoh/ui`, and its tests do not call this check | a missing value, a pair of colours below the floor in light or dark, also on the picture behind the page, a value for dark that does not come from `light-dark()`, and one mode without a reason. It measures in the browser, because some values are mixed there |
| axe on every page, in light and dark | the page tests of each project, as it is now | errors in accessibility that axe can find |
| Height on a phone, the keyboard, and no movement for who asked for none | the tests of `@vyoh/ui` | a shared part that breaks one of those |
| The check of a look, on each look in the package, at the size of a phone and of a laptop | the tests of `@vyoh/ui` | a look in the package that goes below the floor |
| Pictures of every part in all its states, in neutral and the look of the platform's own pages, light and dark, in the engine of Chrome with a mouse and in that of Safari with a finger | the pipeline of `platform` | a part that looks different, until someone approves the new picture |
| Size of each part | the tests of `@vyoh/ui` | a part that grows over its limit |
| Each part drawn on a server and taken over by a browser, in the engines of Chrome, Safari and Firefox | the tests of `@vyoh/ui` | a part that is another one on the server, which React repairs without a word |

**By hand** remains whether a state is also a word or a shape, and whether a project's own parts are large enough to touch.

**The pictures are the last place where someone sees a change.** New versions of our own packages merge by themselves in every project, and nothing merges by itself in `platform`. The pipeline makes the pictures, so the laptop's way of drawing letters does not matter. It cannot write in the repo, so approving is a command on the laptop: it fetches the new pictures of that run and commits them. The [README of the package](../packages/ui/README.md#pictures) says how.

A limit on the size of a whole page waits until a few projects show what is normal, as [`starter.md`](starter.md) says.

## vyoh.gg, Engram and Angular

- **vyoh.gg** keeps its own components. It has more than the shared set, and they are tied to its glass and movement. It gives only its look file, when it starts to use the shared sign-in.
- **Engram** takes over the tokens and the shared parts when it moves onto the platform. That is 353 class names in 36 files, 27 buttons and 10 fields.
- **Angular** gets nothing of its own. The CSS never depends on React, so the first Angular project can use the classes, with Angular Aria for behaviour.

## What can go wrong

| What | What stops it |
|---|---|
| A new version breaks a CSS rule that a project wrote on a shared class | No check. The classes are part of what the package promises: one that is renamed or removed is named in the text of the release |
| Text over a picture is hard to read | axe leaves out text on any picture or gradient. The look check measures the picture behind the page. For another one, such as a photo in a screen, whoever makes the screen has to look |
| A project writes a colour of its own, outside the tokens | axe finds it when it is text on a plain ground. Nothing else does |
| Another site under `vyoh.gg` writes nonsense in the cookie | The script accepts two words, and otherwise follows the system |
| The address of the sign-in page names a project that does not exist | It gets the look of the platform's own pages. The script never uses the name from the address in a path or on the page |
| Fonts make the sign-in page slow, or move the text when they arrive | The font of the platform's look is 34 kB. The step for the page has a limit, and asks for text that does not move. Until ours is there, Arial or Roboto stands in, set to the same width and height |
| Every look is in one file, so everyone loads all of them | A look is about 0.7 kB compressed, and its fonts load only where they are used |
| Keycloak is down, and nginx shows a page of its own | The page has the colours in itself and uses a font of the system |

## Build steps

Each step fits one session and is merged on its own. A release and every setting on npm wait for the owner.

1. **The tokens and the first classes,** in `platform`. Done on 2026-12-27. The folder `packages/ui`, with `private` in its `package.json` so that a release leaves it out. In it are `tokens.css`, the neutral look, the look of the platform's own pages with its brief, and the script for light and dark. The CSS covers the button, the field and the text of an error. A test page shows them in both looks. Done when that page has no errors that axe can find, in light and dark, at phone and desktop size. The tests cover the height of both parts on a phone, and less movement.
2. **The check of a look,** in the same folder. Done on 2026-12-27. `checkLook(page)` measures the page that a test has open, and gives back a list of sentences, which is empty when the look is fine. A project calls it in its page tests as it calls axe: `expect(await checkLook(page)).toEqual([])`. Done when a missing value, a pair below the floor in one mode, a pair that fails only under the pointer, and one mode without a reason each make it fail, and both looks pass.

   **Then step 2 of sign-in, the sign-in page,** which uses these files. Done on 2026-12-27 too. It added the font that stands in until ours is there, and a page that is as high as the window, so that a ground does not start again below a short one.

3. **The package.** Done on 2026-12-28. The button, the rows that open and the switch in React, `tailwind.css` and the Vite plugin. Done when the tests cover the keyboard for each part, the height on a phone and less movement for the new ones, and the six combinations of system and choice, also for a look with one mode. A build without the plugin has to fail the test on `light-dark()`. A small project that installs the packed file shows a component copied from shadcn in the right look. The tests make that project themselves, from `packages/ui/tests/project`. The package was still `private` then.
4. **Pictures and sizes.** Done on 2026-12-28. The tests of `@vyoh/ui` compare 20 pictures and weigh each part. Done when one changed corner makes the pipeline red with a picture of the difference, and the command that approves it makes it green. A part above its limit makes it red too.
5. **The release.** Done on 2026-12-28. `private` is gone, and the tests and scripts that name our packages know the fourth. The first version, 0.6.0, went to npm by hand, as with the other packages. The next one, 0.7.1, came from the pipeline with the other three, with a signed origin. 0.7.0 never got there: the job that offers the packages had not installed what this one needs to be built. Done when the first version is on npm, the pipeline may offer the next one, and `private` is nowhere left.
6. **The template and `create`.** Done on 2026-12-28. The look file, the brief, the plugin and the look check. The template's button comes from the package, and the release, 0.8.0, came from the pipeline. `verify` refuses a project with a look file or with `@vyoh/ui` whose tests do not call the check. It only reads the text of the tests, so it does not notice one that is skipped. Done when a new project passes, and fails with a colour below the floor and without the call of the check. After the release, `hello` has taken it over and looks as it did. Its first visit, 98.7 kB in `starter.md`, grew by 3 kB at most. It was 99.6 kB just before and is 100.6 kB now, with `ask()` and the reporter of errors in it too (see [`starter.md`](starter.md), "The packages"). Its button is 2 px narrower and has a darker edge under the pointer, which the owner looked at first.

   **Then step 13 of pulse, the console,** the first screen with all of it.

7. **The public page.** Done on 2026-12-29, as the project `ui-page` at [`ui.vyoh.gg`](https://ui.vyoh.gg), in [a repo of its own](https://github.com/sergeantjonas/ui-page). It shows each part in each look with a switch, its contrast, its size and its code. Done when it was live, and axe found no errors in any look, also with what opens above the page.

   - **The looks** are the two of the package, and two that are made for the page, Newspaper and Loud. Each file is in the page as it is, turned off until someone chooses it.
   - **A new part cannot be forgotten.** The page reads the parts, the looks and the sizes from the installed package. A release with a new part stops its build until someone writes the example, so the pull request of the update bot is red there until then. A test fails when a component of a part is in no example, or a class of `ui.css` is on no real part.
   - **The contrast** is what the browser of the visitor measures in the examples. The tests of the page call `checkLook` in every look too.

The changes that this plan asked of `starter.md`, `updates.md` and `platform.md` in the private repo `commonplace` are made.

## Later

| What | When |
|---|---|
| A menu, on Base UI | the first screen that needs one |
| Pictures in a project | when an update breaks a project's own CSS rule |
| Parts in Angular, or an Angular example on the public page | the first Angular project |
| Tokens in the standard JSON format | when Figma or a phone app has to read them |
| Colours for charts | the first chart with more than one series |
| A line chart | when pulse has numbers over time |
