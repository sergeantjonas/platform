# @vyoh/ui

What the projects on `vyoh.gg` share of how they look: the names of the colours and sizes, and the parts that have rules for the keyboard or a screen reader. Each project has a look of its own on top. The reasons are in [`docs/design-system.md`](https://github.com/sergeantjonas/platform/blob/main/docs/design-system.md). It is being built, and is not on npm yet: `private` in its `package.json` keeps it out of a release.

| File                 | Holds                                                                                |
| -------------------- | ------------------------------------------------------------------------------------ |
| `tokens.css`         | the names, with a value for each that follows from the 15 of a look                  |
| `ui.css`             | the parts, as classes                                                                |
| `mode.js`            | sets a choice for light or dark before anything is drawn                             |
| `looks/neutral.css`  | the look that a project starts with, and the list of the 15 values                   |
| `looks/platform.css` | the look of sign-in, the gate and the devhub, for the reasons in `looks/platform.md` |

A page needs no React, and no reset of the browser's own styles:

```html
<script src="mode.js"></script>
<link rel="stylesheet" href="tokens.css" />
<link rel="stylesheet" href="ui.css" />
<link rel="stylesheet" href="look.css" />
```

The script stands in the head, without `defer`. A page that is only dark has `data-mode="dark"` on `<html>`, and then no choice changes that. A part of a page can have a mode of its own in the same way.

## The parts

```html
<button class="ui-button ui-button-primary" type="button">Save</button>

<div class="ui-field">
  <label class="ui-field-label" for="name">Name</label>
  <input class="ui-input" id="name" aria-invalid="true" aria-describedby="name-error" />
  <p class="ui-error" id="name-error">Fill in a name.</p>
</div>
```

- **Button:** `ui-button` with `ui-button-primary`, `ui-button-outline`, `ui-button-quiet` or `ui-button-danger`, also on a link. One with only an icon gets `ui-button-icon` too, and an `aria-label`. While it is busy it has `aria-disabled="true"` and not `disabled`, so it keeps the focus. The page then has to ignore the click itself.
- **Field:** `ui-input` is for an `input` with text and for a `textarea`. `aria-invalid="true"` gives it the edge of an error. `ui-hint` is for help below it, and `ui-error` for what is wrong.
- **On a phone,** both are 44 px high, whatever the look says. A field has text of at least 16 px there, because an iPhone zooms in on smaller text.
- **Who asked for less movement gets none.** A look cannot change that.

A project that wants a part to look different writes a rule on its class. The classes here are in a layer (`@layer components`), so any rule outside a layer wins, and a class of Tailwind too.

## Working on it

```sh
pnpm --filter @vyoh/ui run page    # opens the test page, with a switch for the look and the mode
pnpm --filter @vyoh/ui run verify  # the tests, in the engines of Chrome, Safari and Firefox
```

The fonts in `looks/fonts` are from `@fontsource-variable/hanken-grotesk` and `@fontsource-variable/jetbrains-mono`, both 6.0.0, with only the Latin letters. Another letter, such as the Ł in a name, comes from a font of the system. Their licences are beside them.
