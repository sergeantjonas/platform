# @vyoh/ui

What the projects on `vyoh.gg` share of how they look: the names of the colours and sizes, and the parts that have rules for the keyboard or a screen reader. Each project has a look of its own on top. The reasons are in [`docs/design-system.md`](https://github.com/sergeantjonas/platform/blob/main/docs/design-system.md). It is being built, and is not on npm yet: `private` in its `package.json` keeps it out of a release.

| File                 | Holds                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------- |
| `tokens.css`         | the names, with a value for each that follows from the 15 of a look                   |
| `ui.css`             | the parts, as classes                                                                 |
| `mode.js`            | sets a choice for light or dark before anything is drawn                              |
| `looks/neutral.css`  | the look that a project starts with, and the list of the 15 values                    |
| `looks/platform.css` | the look of sign-in, the gate and the console, for the reasons in `looks/platform.md` |
| `src/check-look.ts`  | the check of a look, and the list of what has to be readable                          |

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

## The check of a look

A test opens a page that has the look, and asks what is wrong with it:

```ts
import { checkLook } from '../src/check-look.ts';

test('has a look that everyone can read', async ({ page }) => {
  await page.goto('/');
  expect(await checkLook(page)).toEqual([]);
});
```

The check sets the page to light and to dark for a moment, and puts it back. Each problem is a sentence that names the token, such as ``In dark, `--input` on `--card` is 2.41 to 1. The edge of a field needs 3.`` A token that the look does not write itself, such as `--primary-hover`, follows from others in `tokens.css`. The look can give it a value of its own.

- **What it measures:** all text, the edge of a field, the focus ring, and a line or a mark in `--brand`, on the background, a card and a popover, in light and dark. The text of a button is measured on the button, also under the pointer and while it is pressed. The list is at the top of the file. A colour that is see-through is first laid over what is under it. A colour that only some screens can show is measured as the other screens show it.
- **What it leaves out:** `--border`, because it is only decoration, and the names for components copied from shadcn that no part here uses, such as `--card-foreground`.
- **A look with a `--ground`:** the check takes a picture of the ground, as large as the window of the test, and measures at its worst spot. Run it at the size of a phone too, because gradients can overlap there. The picture takes about 0.1 seconds for each mode, and 0.6 for one with as many colours as a photo.
- **A look with one mode** writes `--only-mode: dark` and the reason in `--only-mode-because`. Only that mode is measured, so the page has to have `data-mode="dark"` on `<html>`.
- **The value for dark comes from `light-dark()`,** and not from a media query or a selector. Vite 8 rewrites `light-dark()` for old browsers by default, and the check fails on that too.

## Working on it

```sh
pnpm --filter @vyoh/ui run page    # opens the test page, with a switch for the look and the mode
pnpm --filter @vyoh/ui run verify  # the tests, in the engines of Chrome, Safari and Firefox
```

The fonts in `looks/fonts` are from `@fontsource-variable/hanken-grotesk` and `@fontsource-variable/jetbrains-mono`, both 6.0.0, with only the Latin letters. Another letter, such as the Ł in a name, comes from a font of the system. Until Hanken Grotesk is there, Arial or Roboto stands in for it, set to its width and height, so that no text moves. Their licences are beside them.
