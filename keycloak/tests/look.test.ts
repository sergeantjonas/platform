import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import {
  copyAgain,
  copyLook,
  KNOWN_TOKENS,
  type Project,
  Refused,
  writeLook,
} from '../scripts/lib/look.ts';

const ROOT = join(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const market = read('keycloak/tests/looks/market.css');
const MARKET: Project = { name: 'market', title: 'Market' };

/** The look with another value for one token, or with one more. */
const withToken = (token: string, value: string) => {
  const line = new RegExp(`--${token}: [^;]*;`);
  const changed = `--${token}: ${value};`;
  return line.test(market)
    ? market.replace(line, () => changed)
    : market.replace(':root {', () => `:root { ${changed}`);
};
const copied = (css: string, project = MARKET) => copyLook(css, project).css;

test('a copy has the tokens and the fonts of the look, under names of its own', () => {
  const { css, fonts, leftOut } = copyLook(market, MARKET);

  expect(css).toContain(':root[data-look="project-market"] {');
  expect(css).toContain('--background: light-dark(oklch(0.92 0.16 98), oklch(0.25 0.09 295));');
  expect(css).toContain('--ground: radial-gradient(circle at 85% 0%, light-dark(');
  // The font of another look has another name, and the file is ours.
  expect(css).toContain('font-family: "market Bricolage Grotesque";');
  expect(css).toContain('--font-sans: "market Bricolage Grotesque", system-ui, sans-serif;');
  expect(fonts.map((file) => parse(file).base)).toEqual([
    'bricolage-grotesque-latin-wght-normal.woff2',
  ]);
  // What moves could carry a button off the page.
  expect(leftOut).toEqual(['shadow-overlay', 'duration', 'enter', 'press']);
  expect(css).not.toMatch(/--(?:duration|enter|press|shadow-overlay):/);
});

test('a look with one mode says so in the copy, and not when that is in a comment', () => {
  const cinema = copied(read('keycloak/tests/looks/cinema.css'), { name: 'cinema', title: 'C' });
  expect(cinema).toContain('--only-mode: dark;');
  expect(cinema).toContain('--only-mode-because: "The posters are the only bright thing.";');

  expect(copied(`/* --only-mode: dark; */ ${market}`)).not.toContain('only-mode');
});

test('a copy keeps each way to write a colour', () => {
  for (const colour of [
    ...['#8af', 'oklch(62% 0.19 250)', 'oklch(0.62 0.19 250deg)', 'lab(50% 40 59.5)'],
    ...[
      'rgb(1, 2, 3)',
      'rgb(1 2 3)',
      'hsl(0.5turn 40% 50%)',
      'color-mix(in srgb, #fff 90%, black)',
    ],
  ])
    expect(copied(withToken('primary', colour))).toContain(`--primary: ${colour};`);
  expect(copied(withToken('border', 'oklch(62% 0.19 250 / 50%)'))).toContain('250 / 50%);');
});

test('a look may refer to what the shared look works out, however often', () => {
  const brand = market.replace(/--brand: .*;/, '').replace(/--ring: .*;/, '--ring: var(--brand);');
  expect(copied(brand)).toContain('--ring: var(--brand);');

  const chain = ['card', 'popover', 'border', 'hover', 'destructive-hover', 'background', 'input'];
  chain.push('foreground', 'muted-foreground', 'primary', 'primary-hover', 'primary-press', 'ring');
  let css = market.replace(/--brand: .*;/, '');
  for (const [index, token] of chain.slice(0, -1).entries()) {
    const next = `var(--${chain[index + 1]})`;
    const half = `color-mix(in oklab, ${next}, ${next})`;
    const mixed = `color-mix(in oklab, ${half}, ${half})`;
    css = css
      .replace(new RegExp(`--${token}: [^;]*;`), '')
      .replace(':root {', `:root { --${token}: ${mixed};`);
  }
  const from = performance.now();
  copied(css);
  expect(performance.now() - from).toBeLessThan(1_000);
});

test('knows every token of the shared look', () => {
  const files = ['packages/ui/tokens.css', 'packages/ui/looks/neutral.css'].map(read).join('\n');
  const names = [...files.matchAll(/^\s*--([\w-]+):/gm)].map(([, name]) => name);
  expect([...KNOWN_TOKENS].sort()).toEqual([...new Set(names)].sort());
});

test('our own looks can be copied', () => {
  copied(read('packages/ui/looks/neutral.css'));
});

const good = market.slice(market.indexOf(':root'));
const font = (source: string) => market.replace(/url\(.*?\)/, () => source);
/**
 * Each of these got past an earlier version, or was tried on it. They stand under the
 * reason, because a look that is refused for another one would prove nothing.
 */
const REFUSED: Record<string, Record<string, string>> = {
  'something else than `:root`': {
    'an import': `@import "https://evil.test/a.css"; ${market}`,
    'a rule that reads a field': `${market} input[value^="a"] { background: url(https://evil.test/a) }`,
    'text before the page': `${market} :root::before { content: "Call us" }`,
    'a hidden error': `${market} .ui-error { display: none }`,
    'a selector beside :root': market.replace(':root {', ':root, input {'),
    'a rule for some windows': `@media all { ${good} }`,
    'a layer': `@layer utilities { ${good} }`,
    'a property for a token': `${market} @property --card { syntax: "*"; inherits: false }`,
    'the start of a comment in HTML': `<!-- ${market} -->`,
  },
  'not CSS that a browser reads': {
    'a rule inside :root': market.replace(':root {', ':root { input { color: red }'),
    'something that closes early': market.replace(':root {', ':root { --radius: 1; } } body {'),
    'a bracket that is not closed': withToken('ground', 'linear-gradient(#fff, #000'),
    'a quote that is not closed': withToken('font-sans', '"Bricolage Grotesque, sans-serif'),
    'a bracket that is open at the end': `${good.replace(/\}\s*$/, '')} --hover: rgb(0 0 0 / 0.5`,
    'a quote that is open at the end': `${market} "`,
    'a block that is open at the end': good.replace(/\}\s*$/, ''),
  },
  'still open at the end': {
    'a comment that is open at the end': `${market} /* `,
  },
  'longer than any look': { 'a file of any length': `${market} /* ${'x'.repeat(20_000)} */` },
  'refers to itself': {
    'a value that is itself': withToken('destructive', 'var(--destructive)'),
    'a value of the shared look that leads back': market
      .replace(/--brand: .*;/, '')
      .replace(/--primary: .*;/, '--primary: var(--brand);'),
    'two values that are each other': withToken('input', 'var(--ring)').replace(
      /--ring: .*;/,
      '--ring: var(--input);',
    ),
  },
  'not one of our tokens': {
    'a property that is no token': market.replace(':root {', ':root { display: none;'),
    'a name that is not ours': withToken('evil', '1px'),
    'a name that every object has': withToken('constructor', '1px'),
  },
  'is there twice': { 'a value twice': market.replace(':root {', ':root { --radius: 0;') },
  'is `!important`': { 'a value that wins from ours': withToken('radius', '0 !important') },
  'gives no value for `--destructive`': {
    'a missing value': market.replace(/--destructive: .*;/, ''),
  },
  'a backslash': {
    'a word with an escape': withToken('ground', 'u\\72l(https://evil.test/a)'),
  },
  'not on the list of what may be there': {
    'an empty value': withToken('card', ''),
    'a picture from elsewhere': withToken('ground', 'url(https://evil.test/a)'),
    'a picture in quotes': withToken('ground', 'url("//evil.test/a")'),
    'a set of pictures': withToken('ground', 'image-set("https://evil.test/a" 1x)'),
    'a picture between layers': withToken('ground', 'linear-gradient(#fff, #000), url(/a)'),
    'a picture in a gradient': withToken('ground', 'linear-gradient(#fff, #000, url(/a))'),
    'a fallback of a variable': withToken('card', 'var(--none, url(https://evil.test/a))'),
    'a fallback of a token': withToken('card', 'var(--background, #fff)'),
    'an attribute of the page': withToken('ground', 'attr(value)'),
    'an error that is not there': withToken('destructive', 'transparent'),
    'an error that is nearly not there': withToken('destructive', 'oklch(0.5 0.2 27 / 0.01)'),
    'an error with four figures': withToken('destructive', '#f000'),
    'an error mixed with nothing': withToken(
      'destructive',
      'color-mix(in oklab, #f00 1%, transparent)',
    ),
    'an error of two small parts': withToken(
      'destructive',
      'color-mix(in oklab, #f00 1%, #f00 1%)',
    ),
    'an error through another token': withToken('destructive', 'var(--hover)'),
    'an error in one mode': withToken('destructive', 'light-dark(#f00, transparent)'),
    'an edge as the text is': withToken('input', 'currentColor'),
    // A browser drops these, and the error then has the colour of the text.
    'commas where there are none': withToken('destructive', 'oklch(0.5, 0.2, 27)'),
    'commas with two kinds of parts': withToken('destructive', 'rgb(1, 50%, 3)'),
    'commas without a share': withToken('destructive', 'hsl(120, 50, 50)'),
    'a comma too many': withToken('destructive', 'rgb(1, 2, 3,)'),
    'an angle that is none': withToken('destructive', 'hsl(1deg 2deg 3deg)'),
    'an angle in another unit': withToken('destructive', 'oklch(0.5 0.2 20rad)'),
    'a share where an angle stands': withToken('destructive', 'oklch(0.5 0.2 50%)'),
    'more than all of a colour': withToken('destructive', 'color-mix(in srgb, #f00 101%, #fff)'),
    'two parts of a colour': withToken('destructive', 'rgb(1 2)'),
    'less than nothing of a colour': withToken(
      'destructive',
      'color-mix(in oklab, #f00 -5%, #fff)',
    ),
    'a space that is none': withToken('destructive', 'color-mix(in url, #f00, #fff)'),
    'a token without its dashes': withToken('destructive', 'var(foreground)'),
    'a word in a gradient': withToken('ground', 'linear-gradient(to nowhere, #fff, #000)'),
    'a unit that is none in a gradient': withToken('ground', 'linear-gradient(#fff 1dpi, #000)'),
  },
  'more than 8 layers': {
    'more layers than a picture needs': withToken(
      'ground',
      Array(9).fill('linear-gradient(#fff, #000)').join(', '),
    ),
  },
  'fewer than two colours': {
    'a gradient without colours': withToken('ground', 'linear-gradient(0px, 0px)'),
    'a gradient of one colour': withToken('ground', 'linear-gradient(to right, #fff)'),
  },
  'an empty place, or two colours at one': {
    'a gradient of nothing': withToken('ground', 'linear-gradient()'),
    'a gradient that ends with nothing': withToken('ground', 'linear-gradient(#fff, #000, )'),
    'a gradient with two colours at one place': withToken(
      'ground',
      'linear-gradient(#fff #000, #fff)',
    ),
  },
  'which is not between': {
    'a size without a unit': withToken('control', '2'),
    'a size in another unit': withToken('control', '3vh'),
    'text of no size': withToken('text-control', '0px'),
    'text that fills the page': withToken('text-control', '100rem'),
    'a button that fills the page': withToken('control', '100vh'),
    'a size that is worked out': withToken('radius', 'calc(1px * 9999)'),
    'a size below zero': withToken('radius', '-1rem'),
    'a weight of nothing': withToken('weight-control', '1'),
  },
  'A font comes from elsewhere': {
    'a font of another site': font('url("https://evil.test/a.woff2")'),
    'a font of another site, with a quote in it': font(`url("https://evil.test/'a.woff2")`),
    'a font of another site, without https': font('url(//evil.test/a.woff2)'),
    'a font of another site, behind a dot': font('url(.//evil.test/a.woff2)'),
    'a second source of a font': market.replace('format("woff2")', ', url(https://evil.test/a)'),
    'a second source, behind a whole one': market.replace(
      'format("woff2")',
      'format("woff2"), url(https://evil.test/a)',
    ),
  },
  'which a look does not need': {
    'a font for some letters': market.replace('font-weight:', 'unicode-range: U+41; font-weight:'),
  },
  'not one of the fonts': {
    'the font of another look': withToken('font-sans', '"cinema Archivo", sans-serif'),
    'the font of the platform': withToken('font-sans', '"Hanken Grotesk", sans-serif'),
    'a font of symbols in quotes': withToken('font-sans', '"Webdings", sans-serif'),
  },
  'a font of a system': {
    'a font of symbols': withToken('font-sans', 'Webdings, sans-serif'),
  },
  'does not end with a word': {
    'only its own font': withToken('font-sans', '"Bricolage Grotesque"'),
  },
  '`--only-mode-because` gives no reason': {
    'one mode without a reason': withToken('only-mode', 'dark'),
  },
  'is not `light` or `dark`': {
    'a mode that is none': withToken('only-mode', 'dim; --only-mode-because: "It is evening."'),
  },
  'not a plain sentence': {
    'a page inside a value': withToken(
      'only-mode',
      'dark; --only-mode-because: "</style><script>alert(1)</script>"',
    ),
    'a reason that the build would change': withToken(
      'only-mode',
      'dark; --only-mode-because: "We use light-dark( in this look."',
    ),
  },
};
for (const [reason, attempts] of Object.entries(REFUSED)) {
  for (const [what, css] of Object.entries(attempts)) {
    test(`refuses ${what}`, () => {
      expect(() => copied(css)).toThrow(Refused);
      expect(() => copied(css)).toThrow(reason);
    });
  }
}

test('refuses more than 60 kB of fonts', () => {
  const both = withToken('font-heading', '"Archivo", sans-serif');
  expect(() => copied(both)).toThrow('The fonts of the look are 76 kB, and at most 60 may be.');
});

test('refuses a name that can be more than a name', () => {
  for (const name of ['', 'Market', 'a"] body, [x="', '../market', 'market/..', '-market', 'a b'])
    expect(() => copied(market, { name, title: 'Market' }), name).toThrow(Refused);
  expect(() => copied(market, { name: 'm'.repeat(61), title: 'Market' })).toThrow(Refused);
  copied(market, { name: 'market', title: "Zoë's films, 2 & more" });
  const written = copied(market, { name: 'market', title: 'Zoe\u0308 \uff41' });
  expect(written).toContain('--project-title: "Zo\u00eb a";');
  const invisible = '\u3164';
  for (const title of [
    '',
    '"; } body {',
    '<b>Market</b>',
    '\u202etekraM',
    invisible,
    'M'.repeat(41),
  ])
    expect(() => copied(market, { name: 'market', title }), title).toThrow(Refused);
});

test('the looks in this repo have nothing that the copy would not write', () => {
  const ours = join(ROOT, 'keycloak/looks');
  const made = mkdtempSync(join(tmpdir(), 'keycloak-test-'));
  onTestFinished(() => rmSync(made, { recursive: true }));
  writeLook(made, market, MARKET);
  expect(readdirSync(join(made, 'fonts'))).toContain('bricolage-grotesque-LICENSE.txt');
  // Its reason begins as the names of its fonts do.
  const cinema = read('keycloak/tests/looks/cinema.css').replace('"The posters', '"cinema posters');
  writeLook(made, cinema, { name: 'cinema', title: 'Cinema' });

  for (const folder of [ours, made]) {
    for (const file of readdirSync(folder).filter((name) => name.endsWith('.css'))) {
      const css = readFileSync(join(folder, file), 'utf8');
      const again = copyAgain(css, parse(file).name);
      expect(again.css).toBe(css);
      for (const font of again.fonts)
        expect(readFileSync(join(folder, 'fonts', parse(font).base))).toEqual(readFileSync(font));
    }
  }
  const css = readFileSync(join(made, 'market.css'), 'utf8');
  expect(() => copyAgain(`${css} body { display: none }`, 'market')).toThrow(Refused);
  const evil = css.replace('fonts/bricolage', '../../bricolage');
  expect(copyAgain(evil, 'market').css).not.toBe(evil);
});
