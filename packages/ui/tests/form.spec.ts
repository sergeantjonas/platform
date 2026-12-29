// The form of the small project: what someone does in it, and what a server says to it.

import { expect, type Locator, type Page, test } from '@playwright/test';
import { openProject } from './open.ts';

type Sent = Record<string, unknown>;

/** Opens the form, and answers what it sends. `answer` gets what was sent. */
async function openForm(
  page: Page,
  answer: (
    sent: Sent,
  ) => { status: number; json: unknown } | undefined | Promise<undefined> = () => ({
    status: 201,
    json: { id: 'new' },
  }),
) {
  const sent: Sent[] = [];
  const heard: string[] = [];
  page.on('pageerror', (error) => heard.push(error.message));
  await openProject(page, 'platform', { path: '/?form' });
  await page.route('**/api/pages', async (route) => {
    const body = route.request().postDataJSON();
    sent.push(body);
    const answered = await answer(body);
    return answered ? route.fulfill(answered) : route.abort();
  });
  const files: string[] = [];
  await page.route('**/api/pages/file', (route) => {
    // Not what is in it, which Safari's engine does not tell a test. As JSON it has another type.
    files.push(route.request().headers()['content-type'] ?? '');
    return route.fulfill({ status: 201, json: { id: 'new' } });
  });
  return { sent, heard, files };
}

const form = (page: Page) => page.getByRole('form', { name: 'Page' });
const field = (page: Page, name: string) => form(page).getByLabel(name, { exact: true });
const save = (page: Page) => form(page).getByRole('button', { name: 'Save' });
const refuse = (issues: unknown[], message = 'No.') => ({
  status: 409,
  json: { statusCode: 409, message, issues },
});

async function fillIn(page: Page): Promise<void> {
  await field(page, 'Title').fill('Rome');
  await field(page, 'Audience').selectOption('me');
  await field(page, 'Guest').fill('Ann');
}

test('shows an error once someone leaves a field, and takes it away at the right letter', async ({
  page,
}) => {
  await openForm(page);
  const title = field(page, 'Title');

  // Who only passes hears nothing, and neither does who is still typing.
  await title.focus();
  await field(page, 'Guest').focus();
  await title.pressSequentially('ab');
  await expect(title).not.toHaveAttribute('aria-invalid');

  await field(page, 'Purpose').focus();
  await expect(title).toHaveAccessibleDescription('At least 3 letters.');
  await expect(field(page, 'Guest')).not.toHaveAttribute('aria-invalid');
  await title.press('End');
  await title.press('c');
  await expect(title).not.toHaveAttribute('aria-invalid');
});

test('sends what the schema made of it, and only that', async ({ page }) => {
  const { sent } = await openForm(page);
  await fillIn(page);
  await field(page, 'Size').fill('4');
  await field(page, 'Until').fill('2026-12-31');
  await field(page, 'Keep a copy').check();
  await field(page, 'Tags').selectOption(['red', 'blue']);
  await field(page, 'Title').press('Enter');

  await expect(page.getByText('Made 1')).toBeVisible();
  const id = '0b0e7a52-6a86-4f3c-9d0c-5f7f3c2f9f11';
  const texts = { title: 'Rome', purpose: '', note: '', audience: 'me' };
  const guests = [{ name: 'Ann' }];
  expect(sent).toEqual([
    { id, ...texts, size: 4, until: '2026-12-31', copy: true, tags: ['red', 'blue'], guests },
  ]);

  // An empty number and an empty date are none.
  await field(page, 'Size').fill('');
  await field(page, 'Until').fill('');
  await field(page, 'Keep a copy').uncheck();
  await field(page, 'Tags').selectOption([]);
  await save(page).click();
  await expect(page.getByText('Made 2')).toBeVisible();
  expect(sent[1]).toEqual({ id, ...texts, copy: false, tags: [], guests });
});

test('gives the first wrong field the focus, once its error is there', async ({ page }) => {
  const { sent } = await openForm(page);
  await field(page, 'Title').fill('Rome');
  // What a screen reader finds at the moment that the field gets the focus.
  await field(page, 'Audience').evaluate((list) => {
    list.addEventListener('focus', () => {
      const error = document.getElementById(list.getAttribute('aria-describedby') ?? '');
      list.dataset.read = `${list.ariaInvalid} ${error?.textContent}`;
    });
  });

  await save(page).press('Enter');
  await expect(field(page, 'Audience')).toBeFocused();
  await expect(field(page, 'Audience')).toHaveAttribute('data-read', 'true Choose one.');
  await expect(field(page, 'Guest')).toHaveAccessibleDescription('Who?');

  // Again when nothing else is wrong than before.
  await save(page).press('Enter');
  await expect(field(page, 'Audience')).toBeFocused();
  expect(sent).toEqual([]);
});

test('shows the first wrong field when it had the focus all along', async ({ page }) => {
  await openForm(page);
  await field(page, 'Title').fill('ab');
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await expect(page.getByText('Title')).not.toBeInViewport();

  // As a tap on a button does on an iPhone, which leaves the focus where it is.
  await form(page).evaluate((form: HTMLFormElement) => form.requestSubmit());
  await expect(page.getByText('Title')).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('At least 3 letters.')).toBeInViewport({ ratio: 1 });
});

test('shows what belongs to no field, also when it is out of sight', async ({ page }) => {
  await openForm(page, () => refuse([], 'This list is closed.'));
  await fillIn(page);
  await page.setViewportSize({ width: 600, height: 400 });
  await save(page).click();
  await expect(page.getByText('This list is closed.')).toBeInViewport({ ratio: 1 });
});

test('opens the row that the first wrong field is in', async ({ page }) => {
  await openForm(page);
  await fillIn(page);
  await page.getByText('More').click();
  await field(page, 'Note').fill('Too long');
  await page.getByText('More').click();
  await expect(field(page, 'Note')).toBeHidden();

  await save(page).click();
  await expect(field(page, 'Note')).toBeFocused();
});

test('hears the first click on its button, also when an error moves it', async ({ page }) => {
  await openForm(page);
  // The whole form, because a field that gets the focus scrolls the page.
  await page.setViewportSize({ width: 1000, height: 1500 });
  await field(page, 'Title').fill('ab');
  const button = await save(page).boundingBox();
  if (!button) throw new Error('The button is not on the page.');
  await page.mouse.move(button.x + button.width / 2, button.y + 4);
  await page.mouse.down();
  await page.waitForTimeout(100);
  await page.mouse.up();

  await expect(field(page, 'Title')).toBeFocused();
  await expect(field(page, 'Guest')).toHaveAttribute('aria-invalid', 'true');
});

test('sends once for two clicks and Enter at the same moment', async ({ page }) => {
  let answered = () => {};
  const wait = new Promise<void>((resolve) => {
    answered = resolve;
  });
  const { sent } = await openForm(page, async () => {
    await wait;
    return undefined;
  });
  await fillIn(page);
  await save(page).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
    button.form?.requestSubmit();
  });
  await expect(save(page)).toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('button', { name: 'Send too' }).click();
  answered();
  await expect(save(page)).not.toHaveAttribute('aria-disabled');
  expect(sent).toHaveLength(1);
});

test('stays busy until what comes after it is done', async ({ page }) => {
  const { sent } = await openForm(page);
  await page.evaluate(() => {
    location.hash = 'wait';
  });
  await fillIn(page);
  await save(page).click();
  await expect(page.getByText('Made 1')).toBeVisible();
  await expect(save(page)).toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('button', { name: 'Send too' }).click();

  await page.evaluate(() => dispatchEvent(new Event('go')));
  await expect(save(page)).not.toHaveAttribute('aria-disabled');
  expect(sent).toHaveLength(1);
});

test('puts what the server refuses beside its field, until that field changes', async ({
  page,
}) => {
  await openForm(page, () =>
    refuse([
      { in: 'body', path: ['title'], message: 'There is one with this title.' },
      { in: 'body', path: ['guests', 0, 'name'], message: 'Ann is away.' },
      { in: 'body', path: ['tags', 1], message: 'Blue is full.' },
      { in: 'body', path: ['id'], message: 'This one is made already.' },
      { in: 'path', path: ['title'], message: 'No such list.' },
    ]),
  );
  await fillIn(page);
  await save(page).press('Enter');

  const title = field(page, 'Title');
  await expect(title).toBeFocused();
  await expect(title).toHaveAccessibleDescription('There is one with this title.');
  await expect(field(page, 'Guest')).toHaveAccessibleDescription('Ann is away.');
  await expect(field(page, 'Tags')).toHaveAccessibleDescription('Blue is full.');
  // A hidden field has no place for a message, and the address is not in the form.
  const others = 'This one is made already.\nNo such list.';
  await expect.poll(() => page.getByRole('alert').innerText()).toBe(others);

  await field(page, 'Purpose').fill('Food');
  await field(page, 'Size').focus();
  await expect(title).toHaveAttribute('aria-invalid', 'true');
  await title.press('End');
  await title.press('!');
  await expect(title).not.toHaveAttribute('aria-invalid');
  await expect(field(page, 'Guest')).toHaveAttribute('aria-invalid', 'true');
});

test('says above the form what belongs to no field, and keeps what was typed', async ({ page }) => {
  const answers = [
    refuse([], 'This list is closed.'),
    undefined,
    { status: 500, json: {} },
    { status: 201, json: { of: 'another shape' } },
    { status: 201, json: { id: 'new' } },
  ];
  const { heard } = await openForm(page, () => answers.shift());
  await fillIn(page);
  const alert = page.getByRole('alert');

  await save(page).click();
  await expect(alert).toHaveText('This list is closed.');
  for (let i = 0; i < 2; i++) {
    // A new one each time, because a screen reader does not read the same one again.
    await alert.evaluate((alert) => alert.setAttribute('data-old', ''));
    const answered = page.waitForEvent('requestfinished').catch(() => {});
    const failed = page.waitForEvent('requestfailed').catch(() => {});
    await save(page).click();
    await Promise.race([answered, failed]);
    await expect(save(page)).not.toHaveAttribute('aria-disabled');
    await expect(alert).toHaveText('Not sent. It is all still here.');
    await expect(alert).not.toHaveAttribute('data-old');
  }
  expect(heard).toEqual([]);

  // A fault of the code: the visitor gets the same text, and the project hears of it.
  await save(page).click();
  await expect
    .poll(() => heard)
    .toEqual([expect.stringMatching(/does not answer as its contract/)]);
  await expect(alert).toHaveText('Not sent. It is all still here.');
  await expect(field(page, 'Title')).toHaveValue('Rome');

  await save(page).click();
  await expect(page.getByText('Made 1')).toBeVisible();
  await expect(alert).toHaveCount(0);
});

test('calls letters in a number an error, and not empty', async ({ page }) => {
  const { sent } = await openForm(page);
  await fillIn(page);
  const size = field(page, 'Size');
  await size.pressSequentially('4e');
  await expect(size).toHaveJSProperty('value', '');

  await field(page, 'Title').focus();
  await expect(size).toHaveAccessibleDescription('This cannot be read.');
  await save(page).click();
  await expect(size).toBeFocused();
  expect(sent).toEqual([]);

  await size.press('End');
  await size.press('Backspace');
  await expect(size).not.toHaveAttribute('aria-invalid');
});

test('calls half a date an error, and not empty', async ({ page }) => {
  const { sent } = await openForm(page);
  await fillIn(page);
  const until = field(page, 'Until');
  await until.focus();
  await page.keyboard.press('1');

  await field(page, 'Title').focus();
  await expect(until).toHaveAccessibleDescription('This cannot be read.');
  await save(page).click();
  await expect(until).toBeFocused();
  expect(sent).toEqual([]);
});

test('checks a file, and gives it to the app as it is', async ({ page }) => {
  const { files } = await openForm(page);
  await fillIn(page);
  const file = field(page, 'File');
  await file.setInputFiles({
    name: 'a.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('far too large'),
  });
  await save(page).click();
  await expect(file).toHaveAccessibleDescription('At most 10 bytes.');
  await expect(file).toBeFocused();

  await file.setInputFiles({ name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from('small') });
  await expect(file).not.toHaveAttribute('aria-invalid');
  await save(page).click();
  await expect(page.getByText('Made 1')).toBeVisible();
  expect(files).toEqual(['text/plain']);
});

test('draws nothing while someone types', async ({ page }) => {
  await openForm(page);
  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-draws');
  const draws = await body.getAttribute('data-draws');
  await field(page, 'Title').pressSequentially('Rome');
  await field(page, 'Purpose').pressSequentially('To eat');
  await expect(body).toHaveAttribute('data-draws', draws ?? '');

  // Also when every letter is checked, as long as the errors stay the same.
  await save(page).click();
  await expect(field(page, 'Guest')).toHaveAttribute('aria-invalid', 'true');
  const after = await body.getAttribute('data-draws');
  await field(page, 'Title').pressSequentially('Rome');
  await expect(body).toHaveAttribute('data-draws', after ?? '');
});

/** Closes the tab, and says whether the browser asked first. */
async function closesAtOnce(page: Page): Promise<boolean> {
  let asked = false;
  page.once('dialog', (question) => {
    asked = question.type() === 'beforeunload';
    void question.dismiss();
  });
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => asked || page.isClosed()).toBe(true);
  return !asked;
}

test('asks before the tab closes with something that is not sent', async ({ page }) => {
  await openForm(page);
  await fillIn(page);
  expect(await closesAtOnce(page)).toBe(false);

  await save(page).click();
  await expect(page.getByText('Made 1')).toBeVisible();
  // Another file is a change too.
  for (const name of ['a.txt', 'b.txt']) {
    await field(page, 'File').setInputFiles({
      name,
      mimeType: 'text/plain',
      buffer: Buffer.from('a'),
    });
    expect(await closesAtOnce(page)).toBe(false);
    await save(page).click();
    await expect(page.getByText(name === 'a.txt' ? 'Made 2' : 'Made 3')).toBeVisible();
  }
  expect(await closesAtOnce(page)).toBe(true);
});

test('counts what someone types while it is sent as not sent', async ({ page }) => {
  await openForm(page);
  await page.route('**/api/pages', async (route) => {
    await field(page, 'Purpose').fill('Later');
    await route.fulfill({ status: 201, json: { id: 'new' } });
  });
  await fillIn(page);
  await save(page).click();
  await expect(page.getByText('Made 1')).toBeVisible();
  expect(await closesAtOnce(page)).toBe(false);
});

const question = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Throw away what you typed?' });

test.describe('in a dialog', () => {
  const dialog = (page: Page) => page.getByRole('dialog', { name: 'New page' });
  const name = (page: Page) => page.getByLabel('Name');
  const open = (page: Page) => page.getByRole('button', { name: 'New page' }).press('Enter');

  test('asks at Escape when something changed, however often it is pressed', async ({ page }) => {
    await openForm(page);
    await open(page);
    await expect(name(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();

    await open(page);
    await name(page).fill('Rome');
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Escape');
      await expect(question(page)).toBeVisible();
      await page.keyboard.press('Escape');
      // React hears a moment later that the browser closed it.
      await expect(page.getByText('Throw away what you typed?')).toHaveCount(0);
      await expect(dialog(page)).toBeVisible();
      await expect(name(page)).toBeFocused();
    }
    await expect(name(page)).toHaveValue('Rome');

    await page.getByRole('button', { name: 'Cancel' }).press('Enter');
    await question(page).getByRole('button', { name: 'Throw away' }).press('Enter');
    await expect(dialog(page)).toBeHidden();
    await expect(page.getByRole('button', { name: 'New page' })).toBeFocused();
  });

  test('leaves Escape to what is open in it', async ({ page }) => {
    await openForm(page);
    await open(page);
    await name(page).fill('Rome');
    await dialog(page).evaluate((dialog) => {
      const help = document.createElement('div');
      help.popover = 'auto';
      help.textContent = 'Some help.';
      dialog.append(help);
      help.showPopover();
    });
    await expect(page.getByText('Some help.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Some help.')).toBeHidden();
    await expect(page.getByText('Throw away what you typed?')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(question(page)).toBeVisible();
  });

  test('starts empty and without errors when it opens again', async ({ page }) => {
    await openForm(page);
    await open(page);
    await name(page).fill('ab');
    await name(page).press('Enter');
    await expect(name(page)).toHaveAttribute('aria-invalid', 'true');
    await page.keyboard.press('Escape');
    await question(page).getByRole('button', { name: 'Throw away' }).click();

    await open(page);
    await expect(name(page)).toHaveValue('');
    await expect(name(page)).not.toHaveAttribute('aria-invalid');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
  });

  test('is not closed by the answer to the form before it', async ({ page }) => {
    let answered = () => {};
    const wait = new Promise<void>((resolve) => {
      answered = resolve;
    });
    await openForm(page);
    await page.route('**/api/pages', async (route) => {
      await wait;
      await route.fulfill({ status: 201, json: { id: 'new' } });
    });
    await open(page);
    await name(page).fill('Rome');
    await name(page).press('Enter');
    await expect(page.getByRole('button', { name: 'Make it' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await page.keyboard.press('Escape');
    await question(page).getByRole('button', { name: 'Throw away' }).click();

    await open(page);
    await name(page).fill('Oslo');
    await expect(page.getByRole('button', { name: 'Make it' })).not.toHaveAttribute(
      'aria-disabled',
    );
    const heard = page.waitForResponse('**/api/pages');
    answered();
    await heard;
    await page.waitForTimeout(100);
    await expect(name(page)).toHaveValue('Oslo');
    await expect(page.getByText('Done 0')).toBeAttached();
  });
});

/** Goes there inside the app, because the project has only one file of HTML. */
const goTo = (page: Page, path: string) =>
  page.evaluate((path) => {
    history.pushState({}, '', path);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);

test('asks before someone goes to another page of the app', async ({ page }) => {
  await openForm(page);
  await goTo(page, '/settings');
  const heading = page.getByLabel('Heading');
  const elsewhere = page.getByRole('link', { name: 'Elsewhere' });
  await heading.fill('Rome');

  await elsewhere.press('Enter');
  await question(page).getByRole('button', { name: 'Keep' }).press('Enter');
  await expect(question(page)).toBeHidden();
  await expect(heading).toHaveValue('Rome');

  await heading.press('Enter');
  await elsewhere.press('Enter');
  await expect(page.getByText('Elsewhere.')).toBeVisible();

  await page.goBack();
  await heading.fill('Rome');
  await page.goBack();
  await question(page).getByRole('button', { name: 'Throw away' }).press('Enter');
  await expect(heading).toBeHidden();
});

test('forgets a check that ends after a later one', async ({ page }) => {
  await openForm(page);
  await goTo(page, '/settings');
  const heading = page.getByLabel('Heading');
  await heading.fill('ab');
  await heading.blur();
  await expect(heading).toHaveAttribute('aria-invalid', 'true');
  await heading.fill('abc');
  await expect(heading).not.toHaveAttribute('aria-invalid');

  await heading.fill('ab');
  await heading.fill('abc');
  await page.waitForTimeout(400);
  await expect(heading).not.toHaveAttribute('aria-invalid');

  // Also when that one belongs to a submit, which then sends what stands there now.
  await heading.fill('ab');
  await heading.press('Enter');
  await heading.press('c');
  await page.waitForTimeout(400);
  await expect(heading).not.toHaveAttribute('aria-invalid');
  await page.getByRole('link', { name: 'Elsewhere' }).press('Enter');
  await expect(page.getByText('Elsewhere.')).toBeVisible();
});

test('says nothing to the project when the page itself stops what is sent', async ({ page }) => {
  let arrived = () => {};
  const isThere = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const { heard } = await openForm(page, () => {
    arrived();
    return new Promise(() => {});
  });
  await goTo(page, '/move');
  const move = page.getByRole('button', { name: 'Move it' });
  await move.click();
  await isThere;
  await page.getByRole('button', { name: 'Stop' }).click();

  await expect(page.getByRole('alert')).toHaveText('Not sent. It is all still here.');
  await expect(move).not.toHaveAttribute('aria-disabled');
  expect(heard).toEqual([]);
});

test.describe('a list that changes while its form is open', () => {
  const press = (page: Page, name: string) => page.getByRole('button', { name }).click();
  const folder = (page: Page) => page.getByLabel('Folder', { exact: true });
  const held = (page: Page) => page.getByLabel('Held by the page');
  const inList = (list: Locator) => list.locator('option').allTextContents();

  test('keeps what was chosen, and sends that', async ({ page }) => {
    const { sent } = await openForm(page);
    await goTo(page, '/move');
    await press(page, 'Without Oslo');

    const byPlace = page.getByLabel('By its place');
    for (const list of [folder(page), held(page), byPlace]) await expect(list).toHaveValue('Oslo');
    expect(await inList(folder(page))).toEqual(['Rome', 'Bonn', 'No folder', 'Oslo']);
    // Still there when the page draws again.
    await press(page, 'Without Oslo');
    await press(page, 'Move it');
    await expect.poll(() => sent).toEqual([{ folder: 'Oslo' }]);
    await expect(folder(page)).toHaveValue('Oslo');
  });

  test('has it once when it comes back, and still chosen', async ({ page }) => {
    await openForm(page);
    await goTo(page, '/move');
    await press(page, 'Without Oslo');
    await press(page, 'With Oslo');

    for (const list of [folder(page), held(page)]) await expect(list).toHaveValue('Oslo');
    expect(await inList(folder(page))).toEqual(['Rome', 'Oslo', 'Bonn', 'No folder']);
    expect(await inList(held(page))).toEqual(['Rome', 'Oslo', 'Bonn']);
  });

  test('lets it go once another one is chosen', async ({ page }) => {
    await openForm(page);
    await goTo(page, '/move');
    await press(page, 'Without Oslo');
    for (const list of [folder(page), held(page)]) {
      await list.selectOption('Bonn');
      await press(page, 'Without Oslo');
      await expect(list).toHaveValue('Bonn');
    }
    // The page draws again at a choice in the list that it holds.
    expect(await inList(held(page))).toEqual(['Rome', 'Bonn']);
    expect(await inList(folder(page))).toEqual(['Rome', 'Bonn', 'No folder']);
  });

  test('does not keep an option that nobody could choose', async ({ page }) => {
    await openForm(page);
    await goTo(page, '/move');
    const list = page.getByLabel('Still to come');
    await expect(list.locator('option:checked')).toHaveText('Loading…');
    await press(page, 'Without Oslo');
    await expect(list).toHaveValue('Rome');
    expect(await inList(list)).toEqual(['Rome', 'Bonn']);
  });

  test('follows the page when that chooses another one', async ({ page }) => {
    await openForm(page);
    await goTo(page, '/move');
    await press(page, 'Bonn for Oslo');
    await expect(held(page)).toHaveValue('Bonn');
    expect(await inList(held(page))).toEqual(['Rome', 'Bonn']);
  });
});
