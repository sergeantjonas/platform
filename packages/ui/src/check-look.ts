import type { Page } from '@playwright/test';

/** What every look gives, each with a CSS property that takes such a value. */
const VALUES: Record<string, string> = {
  background: 'color',
  card: 'color',
  popover: 'color',
  foreground: 'color',
  'muted-foreground': 'color',
  border: 'color',
  input: 'color',
  primary: 'color',
  'primary-foreground': 'color',
  ring: 'color',
  destructive: 'color',
  warning: 'color',
  success: 'color',
  'font-sans': 'font-family',
  radius: 'border-radius',
};

/** What follows from those in tokens.css, as far as it is measured here. */
const FOLLOWS: Record<string, string> = {
  brand: 'color',
  'primary-hover': 'color',
  'primary-press': 'color',
  'checkbox-edge': 'color',
  hover: 'color',
  'destructive-hover': 'color',
  tooltip: 'color',
  'tooltip-foreground': 'color',
  ground: 'background-image',
};

const KINDS: Record<string, string> = {
  color: 'a colour',
  'font-family': 'a font',
  'border-radius': 'a size',
  'background-image': 'a picture or a gradient',
};

const GROUNDS = [['background'], ['card'], ['popover']];
const withOnTop = (colour: string) => GROUNDS.map((ground) => [...ground, colour]);

/**
 * What has to be readable, in every look. A shared part that puts a colour on
 * another ground adds it here, because nothing else measures it.
 */
const PAIRS = [
  { colour: 'foreground', on: [...GROUNDS, ...withOnTop('hover')], needs: 4.5, what: 'Text' },
  { colour: 'muted-foreground', on: GROUNDS, needs: 4.5, what: 'Text' },
  {
    colour: 'primary-foreground',
    on: ['primary', 'primary-hover', 'primary-press'].flatMap(withOnTop),
    needs: 4.5,
    what: 'Text',
  },
  {
    colour: 'destructive',
    on: [...GROUNDS, ...withOnTop('destructive-hover')],
    needs: 4.5,
    what: 'Text',
  },
  { colour: 'warning', on: GROUNDS, needs: 4.5, what: 'Text' },
  { colour: 'success', on: GROUNDS, needs: 4.5, what: 'Text' },
  { colour: 'tooltip-foreground', on: [['tooltip']], needs: 4.5, what: 'Text' },
  { colour: 'input', on: GROUNDS, needs: 3, what: 'The edge of a field' },
  { colour: 'checkbox-edge', on: GROUNDS, needs: 3, what: 'The edge of a ticked checkbox' },
  { colour: 'ring', on: GROUNDS, needs: 3, what: 'The focus ring' },
  { colour: 'brand', on: GROUNDS, needs: 3, what: 'A line or a mark' },
].flatMap(({ on, ...pair }) => on.map((layers) => ({ ...pair, layers })));

const MODES = ['light', 'dark'] as const;
type Mode = (typeof MODES)[number];

/**
 * Says what is wrong with the look of the page that is open, one sentence for each
 * thing, and nothing when the look is fine. It measures in the browser, because
 * some values are mixed there.
 */
export async function checkLook(page: Page): Promise<string[]> {
  const { look, inDark, scheme } = await readBothModes(page);
  const problems = new Set<string>();

  // What follows from the 15 is named once those are right, because most of it is
  // wrong only through them.
  const report = (names: string[], say: (names: string[]) => void) => {
    const given = names.filter((name) => name in VALUES);
    if (names.length > 0) say(given.length > 0 ? given : names);
  };

  const names = Object.keys(look.tokens);
  const written = (name: string) => look.tokens[name]?.value ?? '';
  const moving = names.filter((name) => written(name) !== inDark.tokens[name]?.value);
  report(moving, (names) =>
    problems.add(
      `${names.map((name) => `\`--${name}\``).join(', ')}: the value for dark does not come from \`light-dark()\`, so a part of a page with its own mode does not get it. Write both values in \`light-dark()\`. If the look has that already, the build has rewritten it for old browsers.`,
    ),
  );
  const broken = names.filter((name) => !moving.includes(name) && !look.tokens[name]?.fits);
  report(broken, (names) => {
    for (const name of names) {
      const kind = /currentcolor/i.test(written(name))
        ? 'another colour in each place'
        : `not ${KINDS[VALUES[name] ?? FOLLOWS[name] ?? '']}`;
      problems.add(
        written(name)
          ? `\`--${name}\` is \`${written(name)}\`, which is ${kind}.`
          : `\`--${name}\` has no value, or refers to a token that has none.`,
      );
    }
  });

  const { onlyMode, because } = look;
  const modes = MODES.filter((mode) => mode === onlyMode);
  if (modes.length === 0) {
    modes.push(...MODES);
    if (onlyMode) {
      problems.add(`\`--only-mode\` is \`${onlyMode}\`. It can be \`light\` or \`dark\`.`);
    }
  } else {
    if (!/[^\s"']/.test(because)) {
      problems.add(
        `The look has only ${onlyMode} and does not say why. Write the reason in \`--only-mode-because\`.`,
      );
    }
    if (scheme.replace('only', '').trim() !== onlyMode) {
      problems.add(
        `The look has only ${onlyMode}, and the page still follows the system. Put \`data-mode="${onlyMode}"\` on \`<html>\`.`,
      );
    }
  }

  const unknown = [...moving, ...broken];
  const pairs = PAIRS.filter(
    ({ colour, layers }) =>
      ![colour, ...layers, 'background'].some((name) => unknown.includes(name)),
  );
  const hasGround = written('ground') !== 'none' && !unknown.includes('ground');
  const backgrounds = new Set<string>();
  for (const mode of modes) {
    const picture = hasGround ? await takePictureOfGround(page, mode) : undefined;
    const { background, results } = await page.evaluate(measure, { pairs, mode, picture });
    backgrounds.add(background);

    for (const [index, { colour, needs, what }] of pairs.entries()) {
      const result = results[index];
      if (!result || result.contrast >= needs) continue;
      const on = result.seen.map((name) => `\`--${name}\``).join(' with ');
      const where = hasGround && result.throughAll ? ' at the worst spot of `--ground`' : '';
      // Rounded down, so that it never says 4.5 for something just below.
      const contrast = Math.floor(result.contrast * 100) / 100;
      problems.add(
        `In ${mode}, \`--${colour}\` on ${on} is ${contrast} to 1${where}. ${what} needs ${needs}.`,
      );
    }
  }

  if (modes.length === 2 && backgrounds.size === 1 && !unknown.includes('background')) {
    problems.add(
      '`--background` is the same in light and dark, so the look has one mode. Give each mode a value with `light-dark()`, or name the mode in `--only-mode` and the reason in `--only-mode-because`.',
    );
  }
  return [...problems];
}

/** The tokens in light and in dark, with the system and the page both in that mode. */
async function readBothModes(page: Page) {
  const { system, scheme } = await page.evaluate(() => ({
    system: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
    scheme: getComputedStyle(document.documentElement).colorScheme,
  }));
  const read = async (mode: Mode) => {
    await page.emulateMedia({ colorScheme: mode });
    return page.evaluate(readLook, { mode, properties: { ...VALUES, ...FOLLOWS } });
  };
  const look = await read('light');
  const inDark = await read('dark');
  await page.emulateMedia({ colorScheme: system as Mode });
  return { look, inDark, scheme };
}

/** The ground of the page as large as the window, on its background. */
async function takePictureOfGround(page: Page, mode: Mode): Promise<string> {
  const cover = await page.evaluateHandle((mode) => {
    const cover = document.createElement('div');
    cover.dataset.mode = mode;
    // Above everything, also a dialog that is open, and free of the page's own rules.
    cover.popover = 'manual';
    cover.style.cssText = `
      all: initial; color-scheme: ${mode}; position: fixed;
      inset: 0; width: 100%; height: 100%; margin: 0; border: 0; padding: 0;
      background-color: Canvas;
      background-image: var(--ground), linear-gradient(var(--background), var(--background));
    `;
    document.body.append(cover);
    cover.showPopover();
    return cover;
  }, mode);
  const picture = await page.screenshot({ scale: 'css', animations: 'disabled' });
  await cover.evaluate((cover) => cover.remove());
  return picture.toString('base64');
}

// The two below run in the browser, so they can use nothing from this file.

function readLook({ mode, properties }: { mode: string; properties: Record<string, string> }) {
  const root = document.documentElement;
  const before = root.dataset.mode;
  root.dataset.mode = mode;

  // Where `measure` looks too.
  const style = getComputedStyle(document.body);
  const read = (name: string) => style.getPropertyValue(`--${name}`).trim();
  const tokens: Record<string, { value: string; fits: boolean }> = {};
  for (const [name, property] of Object.entries(properties)) {
    const value = read(name);
    const fits = value !== '' && !/currentcolor/i.test(value) && CSS.supports(property, value);
    tokens[name] = { value, fits };
  }
  const look = { tokens, onlyMode: read('only-mode'), because: read('only-mode-because') };

  if (before === undefined) delete root.dataset.mode;
  else root.dataset.mode = before;
  return look;
}

async function measure({
  pairs,
  mode,
  picture,
}: {
  pairs: { colour: string; layers: string[] }[];
  mode: string;
  picture: string | undefined;
}) {
  // A part of the page with a mode of its own, so the mode of the page stays.
  const part = document.createElement('div');
  part.dataset.mode = mode;
  document.body.append(part);
  const read = (colour: string) => {
    // A new one each time, because a colour that changes can do so slowly.
    const sample = document.createElement('i');
    sample.style.color = colour;
    part.append(sample);
    return getComputedStyle(sample).color;
  };

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser has no canvas to measure colours with.');
  const fill = (colour: string) => {
    context.fillStyle = read(colour);
    context.fillRect(0, 0, canvas.width, canvas.height);
  };

  // What lies under everything: one pixel, or one for each colour that the ground has.
  let under: ImageData;
  if (picture) {
    const bytes = Uint8Array.from(atob(picture), (letter) => letter.charCodeAt(0));
    const ground = await createImageBitmap(new Blob([bytes]));
    canvas.width = ground.width;
    canvas.height = ground.height;
    context.drawImage(ground, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const colours = new Set(new Uint32Array(data.buffer));
    const side = Math.ceil(Math.sqrt(colours.size));
    canvas.width = side;
    canvas.height = side;
    under = new ImageData(side, side);
    const pixels = new Uint32Array(under.data.buffer);
    pixels.fill([...colours][0] ?? 0);
    pixels.set([...colours]);
  } else {
    canvas.width = 1;
    canvas.height = 1;
    // `Canvas` is what the browser shows behind a background that is see-through.
    fill('Canvas');
    fill('var(--background)');
    under = context.getImageData(0, 0, 1, 1);
  }

  const linear = Float64Array.from({ length: 256 }, (_, value) => {
    const share = value / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  const luminancesOf = (names: string[]) => {
    context.putImageData(under, 0, 0);
    for (const name of names) fill(`var(--${name})`);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const light = (at: number) => linear[data[at] ?? 0] ?? 0;
    return Float64Array.from({ length: data.length / 4 }, (_, spot) => {
      const red = spot * 4;
      return 0.2126 * light(red) + 0.7152 * light(red + 1) + 0.0722 * light(red + 2);
    });
  };
  const isOpaque = (name: string) => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = read(`var(--${name})`);
    context.fillRect(0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data[3] === 255;
  };

  const results = pairs.map(({ colour, layers }) => {
    const above = layers.filter((name) => name !== 'background');
    const opaque = above.findLastIndex(isOpaque);
    const ground = luminancesOf(above);
    const text = luminancesOf([...above, colour]);
    let contrast = Number.POSITIVE_INFINITY;
    for (const [spot, a] of ground.entries()) {
      const b = text[spot] ?? a;
      contrast = Math.min(contrast, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05));
    }
    // What lies under an opaque colour is not seen, and is not named.
    const seen = opaque < 0 ? layers : above.slice(opaque);
    return { contrast, seen, throughAll: opaque < 0 };
  });
  const background = read('var(--background)');
  part.remove();
  return { background, results };
}
